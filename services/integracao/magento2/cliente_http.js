const fetchPadrao = require('node-fetch');
const oauth = require('./oauth');
const logChamadas = require('./log');
const { acessoCompleto } = require('./configuracao');

/*
 * Magento 2 (Adobe Commerce / Magento Open Source) — cliente HTTP da API REST (/rest[/<loja>]/V1).
 *
 * Segurança:
 *   MAGENTO2_LIBERADO=S  libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nenhuma chamada
 *                        sai da máquina: a API de desenvolvimento e o demo usam o simulador (demo/magento2_simulado.js).
 *   Token e chaves OAuth nunca vão para mensagens de erro nem para o log (services/integracao/magento2/log.js).
 *
 * Regras de chamada:
 *   - autenticação Bearer (token de integração) ou OAuth 1.0a com HMAC-SHA256 (services/integracao/magento2/oauth.js);
 *   - tempo limite por chamada (TEMPO_LIMITE_MS, MAGENTO2_TEMPO_LIMITE_MS);
 *   - 429: espera o Retry-After (segundos; sem cabeçalho, espera crescente) e repete, em qualquer método (a loja não
 *     processou a chamada);
 *   - 5xx e erro de rede: repete só consultas (GET), com espera crescente; gravação (POST/PUT/DELETE) não é repetida
 *     (poderia gravar duas vezes) — sobe o erro para a fila decidir;
 *   - paginação por searchCriteria (pageSize/currentPage) até a última página (total_count) — listarTodos();
 *   - cada tentativa vira uma linha do log (método, caminho sem a query, status, duração, tentativa, erro mascarado).
 */

const TEMPO_LIMITE_MS = Number(process.env.MAGENTO2_TEMPO_LIMITE_MS) || 30000;
const TENTATIVAS = 4; // 1 + 3 repetições
const ESPERA_BASE_MS = 1000;
const ESPERA_MAXIMA_MS = 60000;
const POR_PAGINA = 100;
const MAX_PAGINAS = 500;

class ErroMagento2 extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));

/** Chamada a este endereço é permitida neste servidor? (fora da máquina só com MAGENTO2_LIBERADO=S) */
function chamadaPermitida(url, env = process.env) {
    return enderecoLocal(url) || env.MAGENTO2_LIBERADO === 'S';
}

/**
 * Query do searchCriteria do Magento. filtros: lista de grupos (E entre grupos); cada grupo é uma lista de condições
 * (OU dentro do grupo): { campo, valor, condicao ('eq', 'gteq', 'in', 'like'...) }. ordem: [{ campo, direcao }].
 */
function searchCriteria({ filtros = [], ordem = [], pageSize = POR_PAGINA, currentPage = 1 } = {}) {
    const q = {};
    filtros.forEach((grupo, i) => {
        (Array.isArray(grupo) ? grupo : [grupo]).forEach((f, j) => {
            const p = `searchCriteria[filter_groups][${i}][filters][${j}]`;
            q[`${p}[field]`] = f.campo;
            q[`${p}[value]`] = Array.isArray(f.valor) ? f.valor.join(',') : String(f.valor ?? '');
            q[`${p}[condition_type]`] = f.condicao || 'eq';
        });
    });
    ordem.forEach((o, i) => {
        q[`searchCriteria[sortOrders][${i}][field]`] = o.campo;
        q[`searchCriteria[sortOrders][${i}][direction]`] = String(o.direcao || 'ASC').toUpperCase();
    });
    q['searchCriteria[pageSize]'] = String(pageSize);
    q['searchCriteria[currentPage]'] = String(currentPage);
    return q;
}

/**
 * Base da API no escopo global (todas as visões de loja): /rest/all/V1. O catálogo grava por aqui — gravado pela visão
 * padrão (/rest/V1 ou /rest/<loja>/V1), o Magento cria valores próprios daquela visão (nome, descrição...), que depois
 * escondem as alterações feitas no escopo global.
 */
function urlGlobal(base) {
    const b = String(base || '').replace(/\/+$/, '');
    return /\/rest(\/[^/]+)?\/V1$/i.test(b) ? b.replace(/\/rest(\/[^/]+)?\/V1$/i, '/rest/all/V1') : b;
}

function montarUrl(base, caminho, query) {
    const url = new URL(`${base.replace(/\/+$/, '')}/${String(caminho).replace(/^\/+/, '')}`);
    Object.entries(query || {}).forEach(([k, v]) => { if (v !== undefined && v !== null) url.searchParams.append(k, String(v)); });
    return url.toString();
}

/** Espera antes da próxima tentativa (ms): Retry-After (segundos) no 429, senão crescente (1 s, 2 s, 4 s...). */
function esperaAntes(tentativa, resposta) {
    const cabecalho = resposta && resposta.headers && typeof resposta.headers.get === 'function' ? resposta.headers.get('retry-after') : null;
    const retry = cabecalho === null || cabecalho === undefined || String(cabecalho).trim() === '' ? NaN : Number(cabecalho);
    if (Number.isFinite(retry) && retry >= 0) return Math.min(ESPERA_MAXIMA_MS, retry * 1000);
    return Math.min(ESPERA_MAXIMA_MS, ESPERA_BASE_MS * (2 ** (tentativa - 1)));
}

/** Mensagem do Magento ({ message, parameters }) com os %1/%nome trocados. */
function mensagemDoMagento(corpo) {
    if (!corpo || typeof corpo !== 'object' || !corpo.message) return '';
    let m = String(corpo.message);
    const p = corpo.parameters;
    if (Array.isArray(p)) p.forEach((v, i) => { m = m.replace(new RegExp(`%${i + 1}`, 'g'), String(v)); });
    else if (p && typeof p === 'object') Object.entries(p).forEach(([k, v]) => { m = m.replace(new RegExp(`%${k}`, 'g'), String(v)); });
    return m;
}

/**
 * Cliente de uma empresa. conf: configuração de configuracao.js (urlRest, autenticacao, token, oauth, empresaId).
 * opcoes (para testes): { fetch, esperar, registrarLog, origem, env, tempoLimiteMs }.
 */
function criarCliente(conf, opcoes = {}) {
    const fetch = opcoes.fetch || fetchPadrao;
    const esperar = opcoes.esperar || esperarPadrao;
    const registrarLog = opcoes.registrarLog || logChamadas.registrar;
    const env = opcoes.env || process.env;
    const tempoLimite = opcoes.tempoLimiteMs || TEMPO_LIMITE_MS;
    const origem = opcoes.origem || null;

    function cabecalhos(metodo, url, temCorpo) {
        const h = { Accept: 'application/json' };
        if (temCorpo) h['Content-Type'] = 'application/json';
        if (conf.autenticacao === 'OAUTH') h.Authorization = oauth.assinar(metodo, url, conf.oauth).cabecalho;
        else h.Authorization = `Bearer ${conf.token}`;
        return h;
    }

    /** Uma chamada. Devolve o JSON (ou null sem corpo). Erro: ErroMagento2 com status. */
    async function chamar(metodo, caminho, { query = null, corpo = undefined, global = false } = {}) {
        const m = String(metodo || 'GET').toUpperCase();
        if (!acessoCompleto(conf)) throw new ErroMagento2('O acesso à loja Magento não foi configurado (URL e token, ou as 4 chaves OAuth).', 0, { configuracao: true });
        const url = montarUrl(global ? urlGlobal(conf.urlRest) : conf.urlRest, caminho, query);
        if (!chamadaPermitida(url, env)) {
            throw new ErroMagento2('As chamadas à loja Magento estão desligadas neste servidor (falta liberar no servidor da API: MAGENTO2_LIBERADO=S).', 0, { desligado: true });
        }
        const rotaLog = `${global ? 'all:' : ''}${caminho}${query && Object.keys(query).length ? '?f' : ''}`;
        for (let tentativa = 1; ; tentativa += 1) {
            const inicio = Date.now();
            let resposta = null;
            let erroRede = null;
            try {
                resposta = await fetch(url, {
                    method: m, headers: cabecalhos(m, url, corpo !== undefined), timeout: tempoLimite,
                    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
                });
            } catch (e) {
                erroRede = e;
            }
            const duracaoMs = Date.now() - inicio;
            if (erroRede) {
                const motivo = erroRede.type === 'request-timeout' ? 'tempo esgotado' : (erroRede.code || erroRede.message);
                registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: 0, duracaoMs, tentativa, origem, erro: `sem resposta: ${motivo}` });
                if (m === 'GET' && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa)); continue; }
                throw new ErroMagento2(`não foi possível conectar à loja Magento (${motivo})`, 0, { rede: true });
            }
            const textoResposta = await resposta.text();
            let json = null;
            try { json = textoResposta ? JSON.parse(textoResposta) : null; } catch (e) { json = null; }
            if (resposta.ok) {
                registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem });
                return json;
            }
            const msg = mensagemDoMagento(json) || (textoResposta ? textoResposta.slice(0, 200) : `HTTP ${resposta.status}`);
            registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem, erro: msg });
            const repetir = tentativa < TENTATIVAS && (resposta.status === 429 || (resposta.status >= 500 && m === 'GET'));
            if (repetir) { await esperar(esperaAntes(tentativa, resposta)); continue; }
            if (resposta.status === 401) {
                throw new ErroMagento2(conf.autenticacao === 'OAUTH'
                    ? 'a loja Magento recusou o acesso (401). Confira as 4 chaves OAuth da integração'
                    : 'a loja Magento recusou o token (401). Confira o token de integração e, no Magento 2.4.4 ou mais novo, se a opção "Permitir token de integração como Bearer" está ligada (Lojas > Configuração > Serviços > OAuth)', 401, { corpo: json });
            }
            throw new ErroMagento2(`a loja Magento respondeu ${resposta.status}: ${msg}`, resposta.status, { corpo: json });
        }
    }

    /**
     * Lista paginada (GET com searchCriteria): junta os items de todas as páginas. criterios: { filtros, ordem }.
     * opcoes: { porPagina, maxItens, aoReceberPagina(items, pagina) }. Devolve { items, total_count, paginas }.
     */
    async function listarTodos(caminho, criterios = {}, { porPagina = POR_PAGINA, maxItens = Infinity, aoReceberPagina = null } = {}) {
        const items = [];
        let total = 0;
        let pagina = 1;
        for (; pagina <= MAX_PAGINAS; pagina += 1) {
            const r = await chamar('GET', caminho, { query: searchCriteria({ ...criterios, pageSize: porPagina, currentPage: pagina }) });
            const lote = (r && Array.isArray(r.items)) ? r.items : [];
            total = Number(r && r.total_count) || 0;
            if (aoReceberPagina) await aoReceberPagina(lote, pagina);
            items.push(...lote);
            // O Magento devolve a última página de novo quando currentPage passa do fim: para pelo total ou página incompleta
            if (lote.length < porPagina || items.length >= total || items.length >= maxItens) break;
        }
        return { items: items.slice(0, maxItens), total_count: total, paginas: pagina };
    }

    return { chamar, listarTodos, conf };
}

module.exports = { criarCliente, chamadaPermitida, searchCriteria, montarUrl, urlGlobal, esperaAntes, mensagemDoMagento, ErroMagento2, TENTATIVAS, POR_PAGINA };
