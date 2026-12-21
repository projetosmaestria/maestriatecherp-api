const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');
const { acessoCompleto } = require('./configuracao');

/*
 * SIS eCommerce — cliente HTTP da API REST da loja (URL configurada por empresa; a SIS não tem endereço padrão).
 *
 * Autenticação como o desktop (uIntegracaoSISeCommerce.pas inicializaHTTP): cabeçalho
 * Authorization: Basic base64(<apelido da loja>:<token>). Chamadas usadas (as mesmas do desktop):
 *   GET /pedidos?status=<código>&pagina=<n>     { pedidos: [...] } — página vazia encerra a leitura
 *   GET /pedidos/<id>                           o pedido (reprocessar); aceita { pedido }, { pedidos: [..] } ou o objeto
 *   PUT /produtos/<id_sku>                      { produtos: [{ id_sku, qtd }] } (estoque) ou { produtos: [{ id_sku, preco }] }
 *
 * Segurança:
 *   SISECOMMERCE_LIBERADO=S  libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nenhuma chamada
 *                            sai da máquina: a API de desenvolvimento e o demo usam o simulador (demo/sisecommerce_simulado.js).
 *   O token vai só no cabeçalho, que nunca entra em mensagem de erro nem no log (log.js grava o caminho sem a query).
 *
 * Regras de chamada:
 *   - tempo limite por chamada (SISECOMMERCE_TEMPO_LIMITE_MS, padrão 30 s);
 *   - 429 (limite de requisições): espera o Retry-After (sem cabeçalho, espera crescente) e repete, em qualquer método;
 *   - 5xx e erro de rede: repete só consultas (GET); gravação (PUT) não é repetida — sobe o erro para a fila decidir;
 *   - pausa mínima entre chamadas da mesma empresa (PAUSA_MS);
 *   - paginação por pagina=1, 2... até a lista vir vazia (listarPaginas), com limite de MAX_PAGINAS;
 *   - cada tentativa vira uma linha do log (método, caminho sem a query, status, duração, tentativa, erro mascarado).
 */

const TEMPO_LIMITE_MS = Number(process.env.SISECOMMERCE_TEMPO_LIMITE_MS) || 30000;
const TENTATIVAS = 4;
const ESPERA_BASE_MS = 1000;
const ESPERA_MAXIMA_MS = 60000;
const MAX_PAGINAS = 200;
const PAUSA_MS = 120;

class ErroSisEcommerce extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));

function chamadaPermitida(url, env = process.env) {
    return enderecoLocal(url) || env.SISECOMMERCE_LIBERADO === 'S';
}

/** URL completa: base + / + caminho (sem barras repetidas) + query. */
function montarUrl(base, caminho, query) {
    const limpo = String(caminho || '').replace(/^\/+/, '').replace(/\/{2,}/g, '/');
    const url = new URL(`${String(base).replace(/\/+$/, '')}/${limpo}`);
    Object.entries(query || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') url.searchParams.append(k, String(v)); });
    return url.toString();
}

function autorizacao(conf) {
    return `Basic ${Buffer.from(`${String(conf.apelidoLoja).trim()}:${String(conf.token).trim()}`, 'utf8').toString('base64')}`;
}

function esperaAntes(tentativa, resposta) {
    const cabecalho = resposta && resposta.headers && typeof resposta.headers.get === 'function' ? resposta.headers.get('retry-after') : null;
    const retry = cabecalho === null || cabecalho === undefined || String(cabecalho).trim() === '' ? NaN : Number(cabecalho);
    if (Number.isFinite(retry) && retry >= 0) return Math.min(ESPERA_MAXIMA_MS, retry * 1000);
    return Math.min(ESPERA_MAXIMA_MS, ESPERA_BASE_MS * (2 ** (tentativa - 1)));
}

/** Mensagem de erro da loja (mensagem, message, erro, error, detail ou o 1º item de erros). */
function mensagemDaLoja(corpo) {
    if (!corpo || typeof corpo !== 'object') return '';
    for (const k of ['mensagem', 'message', 'erro', 'error', 'detail', 'msg']) {
        if (corpo[k] && typeof corpo[k] === 'string') return corpo[k];
    }
    const erros = corpo.erros || corpo.errors;
    if (Array.isArray(erros) && erros.length) return typeof erros[0] === 'string' ? erros[0] : mensagemDaLoja(erros[0]);
    return '';
}

/**
 * Cliente de uma empresa. conf: configuração de configuracao.js (urlBase, apelidoLoja, token, empresaId).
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

    /** Uma chamada. Devolve o JSON (ou null sem corpo). Erro: ErroSisEcommerce com status. */
    async function chamar(metodo, caminho, { query = null, corpo = undefined } = {}) {
        const m = String(metodo || 'GET').toUpperCase();
        if (!acessoCompleto(conf)) throw new ErroSisEcommerce('O acesso à SIS eCommerce não foi configurado (endereço da API, apelido da loja e token).', 0, { configuracao: true });
        const url = montarUrl(conf.urlBase, caminho, query);
        if (!chamadaPermitida(url, env)) {
            throw new ErroSisEcommerce('As chamadas à SIS eCommerce estão desligadas neste servidor (falta liberar no servidor da API: SISECOMMERCE_LIBERADO=S).', 0, { desligado: true });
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
                resposta = await fetch(url, {
                    method: m, timeout: tempoLimite,
                    headers: { Accept: 'application/json', Authorization: autorizacao(conf), ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
                    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
                });
            } catch (e) {
                erroRede = e;
            }
            const duracaoMs = Date.now() - inicio;
            if (erroRede) {
                const motivo = erroRede.type === 'request-timeout' ? 'tempo esgotado' : (erroRede.code || 'falha de rede');
                registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: 0, duracaoMs, tentativa, origem, erro: `sem resposta: ${motivo}` });
                if (m === 'GET' && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa)); continue; }
                throw new ErroSisEcommerce(`não foi possível conectar à SIS eCommerce (${motivo})`, 0, { rede: true });
            }
            // A SIS devolve às vezes caracteres nulos e quebras de linha no meio do JSON (o desktop os tirava antes de ler)
            const textoResposta = String(await resposta.text()).replace(/\u0000/g, '');
            let json = null;
            try { json = textoResposta ? JSON.parse(textoResposta.replace(/[\r\n]+/g, ' ')) : null; } catch (e) { json = null; }
            if (resposta.ok) {
                registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem });
                return json;
            }
            const msg = mensagemDaLoja(json) || (textoResposta && !/^\s*</.test(textoResposta) ? textoResposta.slice(0, 200) : `HTTP ${resposta.status}`);
            registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem, erro: msg });
            const repetir = tentativa < TENTATIVAS && (resposta.status === 429 || (resposta.status >= 500 && m === 'GET'));
            if (repetir) { await esperar(esperaAntes(tentativa, resposta)); continue; }
            if (resposta.status === 401 || resposta.status === 403) {
                throw new ErroSisEcommerce(`a SIS eCommerce recusou o acesso (${resposta.status}). Confira o apelido da loja e o token`, resposta.status, { corpo: json });
            }
            if (resposta.status === 404) throw new ErroSisEcommerce(`a SIS eCommerce não encontrou ${rotaLog.replace(/\?f$/, '')} (404)`, 404, { corpo: json });
            throw new ErroSisEcommerce(`a SIS eCommerce respondeu ${resposta.status}: ${msg}`, resposta.status, { corpo: json, mensagemLoja: msg });
        }
    }

    /**
     * Lista paginada (GET com pagina=1, 2...): junta os itens de `chave` (ex.: pedidos) até uma página vir vazia.
     * Erro numa página depois da primeira não perde o que já foi lido (como o desktop): devolve { itens, paginas, erro }.
     */
    async function listarPaginas(caminho, query = {}, chave = 'pedidos', { maxPaginas = MAX_PAGINAS } = {}) {
        const itens = [];
        let pagina = 1;
        for (; pagina <= maxPaginas; pagina += 1) {
            let r;
            try {
                r = await chamar('GET', caminho, { query: { ...query, pagina } });
            } catch (erro) {
                if (!itens.length) throw erro;
                return { itens, paginas: pagina - 1, erro };
            }
            const lote = r && Array.isArray(r[chave]) ? r[chave] : (Array.isArray(r) ? r : []);
            if (!lote.length) break;
            itens.push(...lote);
        }
        return { itens, paginas: pagina - 1, erro: null };
    }

    return { chamar, listarPaginas, conf };
}

module.exports = { criarCliente, chamadaPermitida, montarUrl, autorizacao, esperaAntes, mensagemDaLoja, ErroSisEcommerce, TENTATIVAS, MAX_PAGINAS };
