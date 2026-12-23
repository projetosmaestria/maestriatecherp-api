const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');
const { acessoCompleto } = require('./configuracao');

/*
 * Commerceplus — cliente HTTP da API REST da loja (URL configurada por empresa; não há endereço padrão).
 *
 * Autenticação como o desktop (uIntegracaoCommerceplus.pas inicializaHTTP): cabeçalhos User e Password. Chamadas usadas
 * (as mesmas do desktop; não há manual da API, as regras vêm do fonte dele):
 *   GET  /v1/pedidos?status=&situacao=&pagina=n   lista (array) — página vazia encerra a leitura
 *   GET  /v1/pedidos/:id                          o pedido
 *   POST /v1/produtos                             cadastro de um SKU
 *   PUT  /v1/estoques e PUT /v1/precos            listas de SKUs
 *   PUT  /v1/pedidos/:id e /v1/pedidos/xmlnfe/:id nota, rastreio e XML
 *   Gravação aceita = { message: "sucesso" }; recusada = { error, message } — inclusive com HTTP 200 (conferirGravacao).
 *
 * Segurança:
 *   COMMERCEPLUS_LIBERADO=S  libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nenhuma chamada
 *                            sai da máquina: a API de desenvolvimento e o demo usam o simulador (demo/commerceplus_simulado.js).
 *   Usuário e senha vão só nos cabeçalhos, que nunca entram em mensagem de erro nem no log (log.js grava o caminho sem a query).
 *
 * Regras de chamada:
 *   - tempo limite por chamada (COMMERCEPLUS_TEMPO_LIMITE_MS, padrão 30 s);
 *   - 407 (é o "limite de requisições" desta API): espera 31 s, como o desktop, e repete, em qualquer método;
 *   - 429: espera o Retry-After (sem cabeçalho, espera crescente) e repete, em qualquer método;
 *   - 5xx e erro de rede: repete só consultas (GET); gravação não é repetida — sobe o erro para a fila decidir;
 *   - pausa mínima entre chamadas da mesma empresa (PAUSA_MS);
 *   - cada tentativa vira uma linha do log (método, caminho sem a query, status, duração, tentativa, erro mascarado).
 */

const TEMPO_LIMITE_MS = Number(process.env.COMMERCEPLUS_TEMPO_LIMITE_MS) || 30000;
const TENTATIVAS = 4;
const ESPERA_BASE_MS = 1000;
const ESPERA_MAXIMA_MS = 60000;
const MAX_PAGINAS = 200;
const PAUSA_MS = 120;
const ESPERA_LIMITE_MS = 31000; // 407: o limite da loja é por 30 segundos

class ErroCommerceplus extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));

function chamadaPermitida(url, env = process.env) {
    return enderecoLocal(url) || env.COMMERCEPLUS_LIBERADO === 'S';
}

/** URL completa: base + / + caminho (sem barras repetidas) + query. */
function montarUrl(base, caminho, query) {
    const limpo = String(caminho || '').replace(/^\/+/, '').replace(/\/{2,}/g, '/');
    const url = new URL(`${String(base).replace(/\/+$/, '')}/${limpo}`);
    Object.entries(query || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') url.searchParams.append(k, String(v)); });
    return url.toString();
}

/** Cabeçalhos de acesso (só caracteres que um cabeçalho HTTP aceita). */
function acesso(conf) {
    const limpo = (v) => String(v ?? '').replace(/[\r\n]/g, '').trim();
    return { User: limpo(conf.usuario), Password: limpo(conf.senha) };
}

function esperaAntes(tentativa, resposta) {
    if (resposta && resposta.status === 407) return ESPERA_LIMITE_MS;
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

/** Resposta 200 de uma gravação que a loja recusou: devolve a mensagem dela, ou '' quando foi aceita. */
function conferirGravacao(json) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) return '';
    const msg = typeof json.message === 'string' ? json.message.trim() : '';
    const erro = json.error;
    if (erro && erro !== 'false' && erro !== '0') return msg || (typeof erro === 'string' ? erro : 'erro sem descrição');
    return msg && !/sucess/i.test(msg) ? msg : '';
}

/**
 * Cliente de uma empresa. conf: configuração de configuracao.js (urlBase, usuario, senha, empresaId).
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

    /** Uma chamada. Devolve o JSON (ou null sem corpo). Erro: ErroCommerceplus com status. */
    async function chamar(metodo, caminho, { query = null, corpo = undefined } = {}) {
        const m = String(metodo || 'GET').toUpperCase();
        if (!acessoCompleto(conf)) throw new ErroCommerceplus('O acesso à Commerceplus não foi configurado (endereço da API, usuário e senha).', 0, { configuracao: true });
        const url = montarUrl(conf.urlBase, caminho, query);
        if (!chamadaPermitida(url, env)) {
            throw new ErroCommerceplus('As chamadas à Commerceplus estão desligadas neste servidor (falta liberar no servidor da API: COMMERCEPLUS_LIBERADO=S).', 0, { desligado: true });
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
                    headers: { Accept: 'application/json', ...acesso(conf), ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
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
                throw new ErroCommerceplus(`não foi possível conectar à Commerceplus (${motivo})`, 0, { rede: true });
            }
            // A loja devolve às vezes caracteres nulos e quebras de linha no meio do JSON (o desktop os tirava antes de ler)
            const textoResposta = String(await resposta.text()).replace(/\u0000/g, '');
            let json = null;
            try { json = textoResposta ? JSON.parse(textoResposta.replace(/[\r\n]+/g, ' ')) : null; } catch (e) { json = null; }
            const recusa = resposta.ok && m !== 'GET' ? conferirGravacao(json) : '';
            if (recusa) {
                registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem, erro: recusa });
                throw new ErroCommerceplus(`a loja respondeu: ${recusa}`, resposta.status, { corpo: json, mensagemLoja: recusa, recusado: true });
            }
            if (resposta.ok) {
                registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem });
                return json;
            }
            const msg = mensagemDaLoja(json) || (textoResposta && !/^\s*</.test(textoResposta) ? textoResposta.slice(0, 200) : `HTTP ${resposta.status}`);
            registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem, erro: msg });
            const repetir = tentativa < TENTATIVAS && ([407, 429].includes(resposta.status) || (resposta.status >= 500 && m === 'GET'));
            if (repetir) { await esperar(esperaAntes(tentativa, resposta)); continue; }
            if (resposta.status === 401 || resposta.status === 403) {
                throw new ErroCommerceplus(`a Commerceplus recusou o acesso (${resposta.status}). Confira o usuário e a senha`, resposta.status, { corpo: json });
            }
            if (resposta.status === 407) throw new ErroCommerceplus('a Commerceplus limitou as consultas (407). Aguarde um minuto', 407, { corpo: json });
            if (resposta.status === 404) throw new ErroCommerceplus(`a Commerceplus não encontrou ${rotaLog.replace(/\?f$/, '')} (404)`, 404, { corpo: json });
            throw new ErroCommerceplus(`a Commerceplus respondeu ${resposta.status}: ${msg}`, resposta.status, { corpo: json, mensagemLoja: msg });
        }
    }

    /**
     * Lista paginada (GET com pagina=1, 2...): junta os itens de `chave` (ex.: pedidos) até uma página vir vazia.
     * Erro numa página depois da primeira não perde o que já foi lido (como o desktop): devolve { itens, paginas, erro }.
     */
    async function listarPaginas(caminho, query = {}, chave = 'pedidos', { maxPaginas = MAX_PAGINAS } = {}) {
        const itens = [];
        let anterior = '';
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
            // Loja que ignora a página devolve sempre o mesmo lote: para em vez de repetir até o limite
            const marca = JSON.stringify(lote.map((x) => x && (x.idpedido ?? x.id)));
            if (marca === anterior) break;
            anterior = marca;
            itens.push(...lote);
        }
        return { itens, paginas: pagina - 1, erro: null };
    }

    return { chamar, listarPaginas, conf };
}

module.exports = { criarCliente, chamadaPermitida, montarUrl, acesso, esperaAntes, mensagemDaLoja, conferirGravacao, ErroCommerceplus, TENTATIVAS, MAX_PAGINAS, ESPERA_LIMITE_MS };
