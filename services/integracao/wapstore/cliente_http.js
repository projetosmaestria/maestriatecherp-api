const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');

/*
 * Wapstore — cliente HTTP da API da loja (URL por empresa). Acesso no cabeçalho Authorization (acesso.js) e App-Token fixo.
 * 401 renova o acesso e repete a chamada uma vez.
 *
 * Segurança: WAPSTORE_LIBERADO=S libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nenhuma
 * chamada sai da máquina: a API de desenvolvimento e o demo usam o simulador (demo/wapstore_simulado.js).
 *
 * Regras de chamada:
 *   - limite da loja: 30 por minuto. Pausa mínima de PAUSA_MS entre as chamadas da mesma loja;
 *   - 429: espera o Retry-After (sem ele, 60 s) e repete, em qualquer método;
 *   - 5xx e erro de rede: repete só consultas (GET); gravação não é repetida — sobe o erro para a fila decidir;
 *   - a loja responde vazio em várias gravações (nota, situação, retirada da fila): 2xx sem corpo é sucesso (null);
 *   - cada tentativa vira uma linha do log.
 */

const TEMPO_LIMITE_MS = Number(process.env.WAPSTORE_TEMPO_LIMITE_MS) || 60000;
const TENTATIVAS = 4;
const ESPERA_BASE_MS = 2000;
const ESPERA_MAXIMA_MS = 90000;
const ESPERA_LIMITE_MS = 60000;
const PAUSA_MS = 2050;
const POR_PAGINA = 100;
const MAX_PAGINAS = 100;

class ErroWapstore extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));
const ultimas = new Map(); // endereço da loja → instante reservado para a última chamada

function chamadaPermitida(url, env = process.env) {
    return enderecoLocal(url) || env.WAPSTORE_LIBERADO === 'S';
}

/** URL completa: base + / + caminho (sem barras repetidas) + query. */
function montarUrl(base, caminho, query) {
    const limpo = String(caminho || '').replace(/^\/+/, '').replace(/\/{2,}/g, '/');
    const url = new URL(`${String(base).replace(/\/+$/, '')}/${limpo}`);
    Object.entries(query || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') url.searchParams.append(k, String(v)); });
    return url.toString();
}

function esperaAntes(tentativa, resposta) {
    const cabecalho = resposta && resposta.headers && typeof resposta.headers.get === 'function' ? resposta.headers.get('retry-after') : null;
    const retry = cabecalho === null || cabecalho === undefined || String(cabecalho).trim() === '' ? NaN : Number(cabecalho);
    if (Number.isFinite(retry) && retry >= 0) return Math.min(ESPERA_MAXIMA_MS, retry * 1000);
    if (resposta && resposta.status === 429) return ESPERA_LIMITE_MS;
    return Math.min(ESPERA_MAXIMA_MS, ESPERA_BASE_MS * (2 ** (tentativa - 1)));
}

/** Mensagem de erro da loja: mensagem, message, erro(s), error(s) — texto, lista ou objeto. */
function mensagemDaLoja(corpo) {
    if (typeof corpo === 'string') return corpo.trim().slice(0, 300);
    if (!corpo || typeof corpo !== 'object') return '';
    const textos = [];
    const juntar = (v) => {
        if (typeof v === 'string' && v.trim()) textos.push(v.trim());
        else if (Array.isArray(v)) v.forEach(juntar);
        else if (v && typeof v === 'object') Object.values(v).forEach(juntar);
    };
    for (const k of ['mensagem', 'message', 'erros', 'errors', 'erro', 'error', 'detalhes', 'detail']) juntar(corpo[k]);
    return [...new Set(textos)].join('; ').slice(0, 300);
}

/** Tira caracteres nulos e as quebras de linha soltas dentro dos textos (o JSON da loja às vezes vem com elas). */
function lerJson(t) {
    const limpo = String(t || '').replace(/\u0000/g, '').trim();
    if (!limpo) return { json: null, texto: '' };
    try { return { json: JSON.parse(limpo), texto: limpo }; } catch (e) { /* tenta sem as quebras */ }
    try { return { json: JSON.parse(limpo.replace(/[\r\n\t]+/g, ' ')), texto: limpo }; } catch (e) { return { json: null, texto: limpo }; }
}

/**
 * Cliente de uma empresa. conf: configuração de configuracao.js. insistir: ação do usuário (tenta mesmo com a recusa recente).
 * opcoes (testes): { fetch, esperar, registrarLog, origem, env, tempoLimiteMs, pausaMs, token: async ({ forcar }) => texto }.
 */
function criarCliente(conf, opcoes = {}) {
    const fetch = opcoes.fetch || fetchPadrao;
    const esperar = opcoes.esperar || esperarPadrao;
    const registrarLog = opcoes.registrarLog || logChamadas.registrar;
    const env = opcoes.env || process.env;
    const tempoLimite = opcoes.tempoLimiteMs || TEMPO_LIMITE_MS;
    const pausa = opcoes.pausaMs ?? (enderecoLocal(conf.urlBase) ? 0 : PAUSA_MS);
    const origem = opcoes.origem || null;
    const acessoDe = require('./acesso');
    const token = opcoes.token || ((o) => acessoDe.obter(conf, { ...o, insistir: !!opcoes.insistir, fetch, env, registrarLog }));

    /** Uma chamada. Devolve o JSON (ou null sem corpo). Erro: ErroWapstore com status (ou ErroAcesso). */
    async function chamar(metodo, caminho, { query = null, corpo = undefined, textoOk = false } = {}) {
        const m = String(metodo || 'GET').toUpperCase();
        if (!conf.urlBase) throw new ErroWapstore('o endereço da API da loja não foi informado na integração', 0, { configuracao: true });
        if (!chamadaPermitida(conf.urlBase, env)) {
            throw new ErroWapstore('as chamadas à Wapstore estão desligadas neste servidor (falta liberar no servidor da API: WAPSTORE_LIBERADO=S)', 0, { desligado: true });
        }
        const rota = String(caminho).replace(/^\/+/, '');
        const rotaLog = `${rota}${query && Object.keys(query).length ? '?f' : ''}`;
        let acesso = await token({ forcar: false });
        let renovou = false;
        for (let tentativa = 1; ; tentativa += 1) {
            if (pausa > 0) {
                const quando = Math.max(Date.now(), (ultimas.get(conf.urlBase) || 0) + pausa);
                ultimas.set(conf.urlBase, quando);
                if (quando > Date.now()) await esperar(quando - Date.now());
            }
            const inicio = Date.now();
            let resposta = null;
            let conteudo = '';
            let erroRede = null;
            try {
                resposta = await fetch(montarUrl(conf.urlBase, caminho, query), {
                    method: m, timeout: tempoLimite,
                    headers: {
                        Accept: 'application/json', 'App-Token': acessoDe.APP_TOKEN, Authorization: `Bearer ${acesso}`,
                        ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
                    },
                    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
                });
                conteudo = await resposta.text();
            } catch (e) {
                erroRede = e;
            }
            const duracaoMs = Date.now() - inicio;
            const log = (status, erro) => registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status, duracaoMs, tentativa, origem, erro });
            if (erroRede) {
                const motivo = erroRede.type === 'request-timeout' || erroRede.type === 'body-timeout' ? 'tempo esgotado' : (erroRede.code || 'falha de rede');
                log(0, `sem resposta: ${motivo}`);
                if (m === 'GET' && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa)); continue; }
                throw new ErroWapstore(`não foi possível conectar à Wapstore (${motivo})`, 0, { rede: true });
            }
            const { json, texto } = lerJson(conteudo);
            if (resposta.ok) {
                // 200 com um texto solto é recusa (a loja faz isso na situação do pedido)
                if (texto && json === null && !textoOk) {
                    const msg = /^\s*</.test(texto) ? 'resposta inesperada (página em vez de dados)' : texto.slice(0, 200);
                    log(resposta.status, msg);
                    throw new ErroWapstore(`a Wapstore respondeu: ${msg}`, 422, { mensagemLoja: msg });
                }
                log(resposta.status, null);
                return json;
            }
            const msg = mensagemDaLoja(json) || (texto && !/^\s*</.test(texto) ? texto.slice(0, 200) : `HTTP ${resposta.status}`);
            log(resposta.status, msg);
            if (resposta.status === 401 && !renovou) {
                renovou = true;
                acesso = await token({ forcar: true });
                continue;
            }
            const repetir = tentativa < TENTATIVAS && (resposta.status === 429 || (resposta.status >= 500 && m === 'GET'));
            if (repetir) { await esperar(esperaAntes(tentativa, resposta)); continue; }
            if (resposta.status === 401) throw new ErroWapstore('a Wapstore recusou o acesso (401) logo depois de renovado: confira no painel da loja as permissões da chave da API', 401, { corpo: json, configuracao: true });
            if (resposta.status === 403) throw new ErroWapstore(`a Wapstore não permitiu a chamada (403): ${msg}`, 403, { corpo: json, mensagemLoja: msg });
            if (resposta.status === 429) throw new ErroWapstore('a Wapstore limitou as chamadas (429). Aguarde alguns minutos', 429, { corpo: json });
            if (resposta.status === 404) throw new ErroWapstore(`a Wapstore não encontrou ${rota} (404)`, 404, { corpo: json, mensagemLoja: 'não encontrado na loja' });
            throw new ErroWapstore(`a Wapstore respondeu ${resposta.status}: ${msg}`, resposta.status, { corpo: json, mensagemLoja: msg });
        }
    }

    /**
     * Lista paginada por offset/limit. chave: 'pedidos', 'categorias', 'atributos'... (ou lista direta). Erro depois da
     * primeira página não perde o que já foi lido: devolve { itens, total, erro }.
     */
    async function listarPaginas(caminho, query = {}, chave = 'pedidos', { maxPaginas = MAX_PAGINAS, porPagina = POR_PAGINA } = {}) {
        const itens = [];
        let total = null;
        let anterior = '';
        for (let pagina = 0; pagina < maxPaginas; pagina += 1) {
            let r;
            try {
                r = await chamar('GET', caminho, { query: { ...query, offset: pagina * porPagina, limit: porPagina } });
            } catch (erro) {
                if (!pagina) throw erro;
                return { itens, total, erro };
            }
            const lote = Array.isArray(r) ? r : (r && Array.isArray(r[chave]) ? r[chave] : []);
            if (r && r.info && Number.isFinite(Number(r.info.total))) total = Number(r.info.total);
            const resumo = JSON.stringify(lote);
            // Loja que ignora o offset devolve sempre a mesma página
            if (!lote.length || resumo === anterior) break;
            anterior = resumo;
            itens.push(...lote);
            if (lote.length < porPagina || (total !== null && total > 0 && itens.length >= total)) break;
        }
        return { itens, total, erro: null };
    }

    return { chamar, listarPaginas, conf };
}

module.exports = { criarCliente, chamadaPermitida, montarUrl, esperaAntes, mensagemDaLoja, lerJson, ErroWapstore, TENTATIVAS, POR_PAGINA, MAX_PAGINAS, PAUSA_MS };
