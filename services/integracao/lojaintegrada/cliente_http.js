const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');
const { acessoCompleto } = require('./configuracao');

/*
 * Loja Integrada — cliente HTTP da API REST (https://api.awsli.com.br/v1/...).
 *
 * Autenticação como o desktop (uIntegracaoLojaIntegrada.pas inicializaHttp): na query string de TODA chamada,
 * format=json&chave_api=<do lojista>&chave_aplicacao=<do parceiro>. O desktop esquecia as chaves na situação do pedido e
 * no rastreio e montava URLs com barra dupla (defeitos 1 e 2 do levantamento): aqui toda chamada passa por montarUrl().
 *
 * Segurança:
 *   LOJAINTEGRADA_LIBERADO=S  libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nenhuma
 *                             chamada sai da máquina: a API de desenvolvimento e o demo usam o simulador
 *                             (demo/lojaintegrada_simulado.js).
 *   As chaves vão só na query, que nunca entra em mensagem de erro nem no log (log.js grava o caminho sem a query).
 *
 * Regras de chamada:
 *   - tempo limite por chamada (LOJAINTEGRADA_TEMPO_LIMITE_MS, padrão 30 s);
 *   - 429 (limite de requisições): espera o Retry-After (sem cabeçalho, espera crescente) e repete, em qualquer método;
 *   - 5xx e erro de rede: repete só consultas (GET); gravação (PUT/POST) não é repetida — sobe o erro para a fila decidir;
 *   - pausa mínima entre chamadas da mesma empresa (PAUSA_MS), como o desktop ("10 req/s");
 *   - paginação por limit/offset até meta.next vazio — listarTodos();
 *   - cada tentativa vira uma linha do log (método, caminho sem a query, status, duração, tentativa, erro mascarado).
 */

const TEMPO_LIMITE_MS = Number(process.env.LOJAINTEGRADA_TEMPO_LIMITE_MS) || 30000;
const TENTATIVAS = 4;
const ESPERA_BASE_MS = 1000;
const ESPERA_MAXIMA_MS = 60000;
const POR_PAGINA = 20;
const MAX_PAGINAS = 500;
const PAUSA_MS = 120;

class ErroLojaIntegrada extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));

function chamadaPermitida(url, env = process.env) {
    return enderecoLocal(url) || env.LOJAINTEGRADA_LIBERADO === 'S';
}

/** URL completa: base + /v1/ + caminho (sem barras repetidas) + chaves + query. */
function montarUrl(base, caminho, query, chaves) {
    const limpo = String(caminho || '').replace(/^\/+/, '').replace(/^v1\//i, '').replace(/\/{2,}/g, '/');
    const url = new URL(`${String(base).replace(/\/+$/, '')}/v1/${limpo}`);
    url.searchParams.append('format', 'json');
    if (chaves) {
        url.searchParams.append('chave_api', chaves.chaveApi);
        url.searchParams.append('chave_aplicacao', chaves.chaveAplicacao);
    }
    Object.entries(query || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') url.searchParams.append(k, String(v)); });
    return url.toString();
}

/** multipart/form-data só com campos de texto (a nota fiscal do pedido, como o desktop: TIdMultiPartFormDataStream). */
function montarMultipart(campos) {
    const limite = `----SaxWebLojaIntegrada${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
    const partes = Object.entries(campos || {}).filter(([, v]) => v !== undefined && v !== null)
        .map(([k, v]) => `--${limite}\r\nContent-Disposition: form-data; name="${String(k).replace(/"/g, '')}"\r\n\r\n${String(v)}\r\n`);
    return { tipo: `multipart/form-data; boundary=${limite}`, corpo: Buffer.from(`${partes.join('')}--${limite}--\r\n`, 'utf8') };
}

function esperaAntes(tentativa, resposta) {
    const cabecalho = resposta && resposta.headers && typeof resposta.headers.get === 'function' ? resposta.headers.get('retry-after') : null;
    const retry = cabecalho === null || cabecalho === undefined || String(cabecalho).trim() === '' ? NaN : Number(cabecalho);
    if (Number.isFinite(retry) && retry >= 0) return Math.min(ESPERA_MAXIMA_MS, retry * 1000);
    return Math.min(ESPERA_MAXIMA_MS, ESPERA_BASE_MS * (2 ** (tentativa - 1)));
}

/** Mensagem de erro da Loja Integrada (error_message, error, mensagem, detail ou o 1º erro de campo). */
function mensagemDaLoja(corpo) {
    if (!corpo || typeof corpo !== 'object') return '';
    for (const k of ['error_message', 'error', 'mensagem', 'message', 'detail']) {
        if (corpo[k] && typeof corpo[k] === 'string') return corpo[k];
    }
    const campos = Object.entries(corpo).find(([, v]) => Array.isArray(v) && v.length && typeof v[0] === 'string');
    return campos ? `${campos[0]}: ${campos[1][0]}` : '';
}

/**
 * Cliente de uma empresa. conf: configuração de configuracao.js (urlBase, chaveApi, chaveAplicacao, empresaId).
 * opcoes (testes): { fetch, esperar, registrarLog, origem, env, tempoLimiteMs, pausaMs }.
 */
function criarCliente(conf, opcoes = {}) {
    const fetch = opcoes.fetch || fetchPadrao;
    const esperar = opcoes.esperar || esperarPadrao;
    const registrarLog = opcoes.registrarLog || logChamadas.registrar;
    const env = opcoes.env || process.env;
    const tempoLimite = opcoes.tempoLimiteMs || TEMPO_LIMITE_MS;
    const pausa = opcoes.pausaMs ?? PAUSA_MS;
    const origem = opcoes.origem || null;
    let ultima = 0;

    /**
     * Uma chamada. Devolve o JSON (ou null sem corpo). Erro: ErroLojaIntegrada com status.
     * corpo = JSON; formulario = { campo: valor } enviado como multipart/form-data (nota fiscal: integration/pedido/nf).
     */
    async function chamar(metodo, caminho, { query = null, corpo = undefined, formulario = null } = {}) {
        const m = String(metodo || 'GET').toUpperCase();
        if (!acessoCompleto(conf)) throw new ErroLojaIntegrada('O acesso à Loja Integrada não foi configurado (chave da API e chave da aplicação).', 0, { configuracao: true });
        const url = montarUrl(conf.urlBase, caminho, query, conf);
        if (!chamadaPermitida(url, env)) {
            throw new ErroLojaIntegrada('As chamadas à Loja Integrada estão desligadas neste servidor (falta liberar no servidor da API: LOJAINTEGRADA_LIBERADO=S).', 0, { desligado: true });
        }
        const rotaLog = `${String(caminho).replace(/^\/+/, '')}${query && Object.keys(query).length ? '?f' : ''}`;
        for (let tentativa = 1; ; tentativa += 1) {
            const falta = pausa - (Date.now() - ultima);
            if (falta > 0) await esperar(falta);
            ultima = Date.now();
            const inicio = Date.now();
            let resposta = null;
            let erroRede = null;
            try {
                const multipart = formulario ? montarMultipart(formulario) : null;
                resposta = await fetch(url, {
                    method: m, timeout: tempoLimite,
                    headers: {
                        Accept: 'application/json',
                        ...(multipart ? { 'Content-Type': multipart.tipo } : (corpo !== undefined ? { 'Content-Type': 'application/json' } : {})),
                    },
                    body: multipart ? multipart.corpo : (corpo !== undefined ? JSON.stringify(corpo) : undefined),
                });
            } catch (e) {
                erroRede = e;
            }
            const duracaoMs = Date.now() - inicio;
            if (erroRede) {
                const motivo = erroRede.type === 'request-timeout' ? 'tempo esgotado' : (erroRede.code || 'falha de rede');
                registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: 0, duracaoMs, tentativa, origem, erro: `sem resposta: ${motivo}` });
                if (m === 'GET' && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa)); continue; }
                throw new ErroLojaIntegrada(`não foi possível conectar à Loja Integrada (${motivo})`, 0, { rede: true });
            }
            const textoResposta = await resposta.text();
            let json = null;
            try { json = textoResposta ? JSON.parse(textoResposta) : null; } catch (e) { json = null; }
            if (resposta.ok) {
                registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem });
                return json;
            }
            const msg = mensagemDaLoja(json) || (textoResposta && !/^\s*</.test(textoResposta) ? textoResposta.slice(0, 200) : `HTTP ${resposta.status}`);
            registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem, erro: msg });
            const repetir = tentativa < TENTATIVAS && (resposta.status === 429 || (resposta.status >= 500 && m === 'GET'));
            if (repetir) { await esperar(esperaAntes(tentativa, resposta)); continue; }
            if (resposta.status === 401 || resposta.status === 403) {
                throw new ErroLojaIntegrada(`a Loja Integrada recusou o acesso (${resposta.status}). Confira a chave da API (gerada no painel da loja em Configurações > Integrações > API) e a chave da aplicação`, resposta.status, { corpo: json });
            }
            if (resposta.status === 404) throw new ErroLojaIntegrada(`a Loja Integrada não encontrou ${rotaLog.replace(/\?f$/, '')} (404)`, 404, { corpo: json });
            throw new ErroLojaIntegrada(`a Loja Integrada respondeu ${resposta.status}: ${msg}`, resposta.status, { corpo: json });
        }
    }

    /**
     * Lista paginada (GET com limit/offset): junta os objects de todas as páginas.
     * opcoes: { porPagina, maxItens, aoReceberPagina(objects, pagina) }. Devolve { objects, total_count, paginas }.
     */
    async function listarTodos(caminho, query = {}, { porPagina = POR_PAGINA, maxItens = Infinity, aoReceberPagina = null } = {}) {
        const objetos = [];
        let total = 0;
        let pagina = 1;
        for (; pagina <= MAX_PAGINAS; pagina += 1) {
            const r = await chamar('GET', caminho, { query: { ...query, limit: porPagina, offset: (pagina - 1) * porPagina } });
            const lote = r && Array.isArray(r.objects) ? r.objects : [];
            const meta = (r && r.meta) || {};
            total = Number(meta.total_count) || total;
            if (aoReceberPagina) await aoReceberPagina(lote, pagina);
            objetos.push(...lote);
            if (!lote.length || !meta.next || lote.length < porPagina || objetos.length >= maxItens) break;
        }
        return { objects: objetos.slice(0, maxItens), total_count: total, paginas: pagina };
    }

    return { chamar, listarTodos, conf };
}

module.exports = { criarCliente, chamadaPermitida, montarUrl, montarMultipart, esperaAntes, mensagemDaLoja, ErroLojaIntegrada, TENTATIVAS, POR_PAGINA };
