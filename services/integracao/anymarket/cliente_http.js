const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');
const { acessoCompleto, PLATAFORMA } = require('./configuracao');

/*
 * AnyMarket — cliente HTTP da API REST v2 (https://api.anymarket.com.br/v2/..., sandbox em sandbox-api.anymarket.com.br).
 *
 * Autenticação (decisão 3): header gumgaToken com o token da empresa + header platform (identifica o integrador, como
 * pede a AnyMarket). Preparado para o OAuth2 da API v3: com client_id/client_secret gravados (tipoAutenticacao OAUTH),
 * o cliente pede o token de acesso (client_credentials) em ANYMARKET_OAUTH_URL e manda Authorization: Bearer.
 *
 * Segurança:
 *   ANYMARKET_LIBERADO=S  libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nenhuma
 *                         chamada sai da máquina: a API de desenvolvimento e o demo usam o simulador
 *                         (demo/anymarket_simulado.js).
 *   O token vai só no header, que nunca entra em mensagem de erro nem no log (log.js grava o caminho sem a query).
 *
 * Regras de chamada:
 *   - tempo limite por chamada (ANYMARKET_TEMPO_LIMITE_MS, padrão 30 s);
 *   - 429 (limite de requisições): espera o ratelimit-reset / Retry-After (sem cabeçalho, espera crescente) e repete;
 *   - 5xx e erro de rede: repete só consultas (GET); gravação (PUT/POST) não é repetida — sobe o erro para a fila decidir;
 *   - pausa mínima entre chamadas da mesma empresa (PAUSA_MS);
 *   - corpo JSON ou XML (texto com tipo application/xml, usado no envio do XML da NF-e);
 *   - cada tentativa vira uma linha do log (método, caminho sem a query, status, duração, tentativa, erro mascarado).
 */

const TEMPO_LIMITE_MS = Number(process.env.ANYMARKET_TEMPO_LIMITE_MS) || 30000;
const TENTATIVAS = 4;
const ESPERA_BASE_MS = 1000;
const ESPERA_MAXIMA_MS = 60000;
const PAUSA_MS = 100;

class ErroAnyMarket extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));

function chamadaPermitida(url, env = process.env) {
    return enderecoLocal(url) || env.ANYMARKET_LIBERADO === 'S';
}

/** URL completa: base (já com /v2) + caminho (sem barras repetidas) + query. */
function montarUrl(base, caminho, query) {
    const limpo = String(caminho || '').replace(/^\/+/, '').replace(/^v2\//i, '').replace(/\/{2,}/g, '/');
    const url = new URL(`${String(base).replace(/\/+$/, '')}/${limpo}`);
    Object.entries(query || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') url.searchParams.append(k, String(v)); });
    return url.toString();
}

function cabecalho(resposta, nome) {
    return resposta && resposta.headers && typeof resposta.headers.get === 'function' ? resposta.headers.get(nome) : null;
}

/** Espera antes da próxima tentativa: ratelimit-reset (segundos) ou Retry-After; sem cabeçalho, 1 s, 2 s, 4 s... */
function esperaAntes(tentativa, resposta) {
    for (const nome of ['ratelimit-reset', 'x-ratelimit-reset', 'retry-after']) {
        const v = cabecalho(resposta, nome);
        const n = v === null || v === undefined || String(v).trim() === '' ? NaN : Number(v);
        if (Number.isFinite(n) && n >= 0) {
            // Alguns servidores mandam o instante (epoch em segundos) em vez dos segundos que faltam.
            const segundos = n > 1e9 ? Math.max(0, n - Math.floor(Date.now() / 1000)) : n;
            return Math.min(ESPERA_MAXIMA_MS, Math.max(ESPERA_BASE_MS, segundos * 1000));
        }
    }
    return Math.min(ESPERA_MAXIMA_MS, ESPERA_BASE_MS * (2 ** (tentativa - 1)));
}

/** Mensagem de erro da AnyMarket (message, details, error ou a 1ª violação). */
function mensagemDaAnyMarket(corpo) {
    if (!corpo || typeof corpo !== 'object') return '';
    const partes = [];
    for (const k of ['message', 'details', 'error_description', 'error', 'mensagem']) {
        if (corpo[k] && typeof corpo[k] === 'string' && !partes.includes(corpo[k])) partes.push(corpo[k]);
    }
    if (Array.isArray(corpo.violations) && corpo.violations.length) {
        const v = corpo.violations[0];
        partes.push(typeof v === 'string' ? v : [v.property, v.message].filter(Boolean).join(': '));
    }
    if (Array.isArray(corpo) && corpo.length && corpo[0] && corpo[0].errorMsg) partes.push(corpo[0].errorMsg);
    return partes.filter(Boolean).join(' — ').slice(0, 300);
}

/**
 * Cliente de uma empresa. conf: configuração de configuracao.js (urlBase, token ou clientId/clientSecret, empresaId).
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
    let oauth = null; // { token, expira }

    /** Token de acesso do OAuth2 (API v3): client_credentials, guardado até 1 min antes de vencer. */
    async function tokenOauth() {
        if (oauth && oauth.expira > Date.now() + 60000) return oauth.token;
        const url = env.ANYMARKET_OAUTH_URL || 'https://api.anymarket.com.br/oauth/access_token';
        if (!chamadaPermitida(url, env)) throw new ErroAnyMarket('As chamadas à AnyMarket estão desligadas neste servidor (falta liberar no servidor da API: ANYMARKET_LIBERADO=S).', 0, { desligado: true });
        const corpo = new URLSearchParams({ grant_type: 'client_credentials', client_id: conf.clientId, client_secret: conf.clientSecret });
        const r = await fetch(url, { method: 'POST', timeout: tempoLimite, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: corpo.toString() });
        const json = await r.json().catch(() => null);
        if (!r.ok || !json || !json.access_token) throw new ErroAnyMarket(`a AnyMarket recusou o acesso OAuth (${r.status})`, r.status);
        oauth = { token: json.access_token, expira: Date.now() + (Number(json.expires_in) || 3600) * 1000 };
        return oauth.token;
    }

    async function autenticacao() {
        if (conf.tipoAutenticacao === 'OAUTH') return { Authorization: `Bearer ${await tokenOauth()}` };
        return { gumgaToken: conf.token };
    }

    /**
     * Uma chamada. Devolve o JSON (ou o texto, ou null sem corpo). Erro: ErroAnyMarket com status.
     * corpo = objeto (JSON; tipoConteudo application/merge-patch+json no PATCH do SKU); xml = texto enviado como
     * application/xml (XML da NF-e).
     */
    async function chamar(metodo, caminho, { query = null, corpo = undefined, xml = null, tipoConteudo = 'application/json' } = {}) {
        const m = String(metodo || 'GET').toUpperCase();
        if (!acessoCompleto(conf)) throw new ErroAnyMarket('O acesso à AnyMarket não foi configurado (token).', 0, { configuracao: true });
        const url = montarUrl(conf.urlBase, caminho, query);
        if (!chamadaPermitida(url, env)) {
            throw new ErroAnyMarket('As chamadas à AnyMarket estão desligadas neste servidor (falta liberar no servidor da API: ANYMARKET_LIBERADO=S).', 0, { desligado: true });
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
                    headers: {
                        Accept: 'application/json',
                        platform: PLATAFORMA,
                        ...(await autenticacao()),
                        ...(xml !== null ? { 'Content-Type': 'application/xml' } : (corpo !== undefined ? { 'Content-Type': tipoConteudo } : {})),
                    },
                    body: xml !== null ? String(xml) : (corpo !== undefined ? JSON.stringify(corpo) : undefined),
                });
            } catch (e) {
                if (e instanceof ErroAnyMarket) throw e;
                erroRede = e;
            }
            const duracaoMs = Date.now() - inicio;
            if (erroRede) {
                const motivo = erroRede.type === 'request-timeout' ? 'tempo esgotado' : (erroRede.code || 'falha de rede');
                registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: 0, duracaoMs, tentativa, origem, erro: `sem resposta: ${motivo}` });
                if (m === 'GET' && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa)); continue; }
                throw new ErroAnyMarket(`não foi possível conectar à AnyMarket (${motivo})`, 0, { rede: true });
            }
            const textoResposta = await resposta.text();
            let json = null;
            try { json = textoResposta ? JSON.parse(textoResposta) : null; } catch (e) { json = null; }
            if (resposta.ok) {
                registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem });
                return json !== null ? json : (textoResposta || null);
            }
            const msg = mensagemDaAnyMarket(json) || (textoResposta && !/^\s*</.test(textoResposta) ? textoResposta.slice(0, 200) : `HTTP ${resposta.status}`);
            registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem, erro: msg });
            const repetir = tentativa < TENTATIVAS && (resposta.status === 429 || (resposta.status >= 500 && m === 'GET'));
            if (repetir) { await esperar(esperaAntes(tentativa, resposta)); continue; }
            if (resposta.status === 401 || resposta.status === 403) {
                if (conf.tipoAutenticacao === 'OAUTH') oauth = null;
                throw new ErroAnyMarket(`a AnyMarket recusou o acesso (${resposta.status}). Confira o token (gerado no painel da AnyMarket em Configurações > Integrações > Token)`, resposta.status, { corpo: json });
            }
            if (resposta.status === 404) throw new ErroAnyMarket(`a AnyMarket não encontrou ${rotaLog.replace(/\?f$/, '')} (404)`, 404, { corpo: json });
            if (resposta.status === 429) throw new ErroAnyMarket('a AnyMarket limitou as chamadas (429); será tentado de novo', 429, { corpo: json, limite: true });
            throw new ErroAnyMarket(`a AnyMarket respondeu ${resposta.status}: ${msg}`, resposta.status, { corpo: json });
        }
    }

    /**
     * Baixa um arquivo por URL completa (XML da nota do Full pelo invoiceLink, etapa 3). O token só vai quando o link é
     * da própria API da AnyMarket (mesmo endereço da base); link de outro lugar (armazenamento do marketplace) vai sem ele.
     * Devolve o texto. Erro: ErroAnyMarket. Uma tentativa a mais em falha de rede ou 5xx.
     */
    async function baixar(url) {
        const destino = String(url || '').trim();
        if (!/^https?:\/\//i.test(destino)) throw new ErroAnyMarket('link do arquivo inválido', 0);
        if (!chamadaPermitida(destino, env)) {
            throw new ErroAnyMarket('As chamadas à AnyMarket estão desligadas neste servidor (falta liberar no servidor da API: ANYMARKET_LIBERADO=S).', 0, { desligado: true });
        }
        const mesmaApi = (() => { try { return new URL(destino).origin === new URL(conf.urlBase).origin; } catch (e) { return false; } })();
        const rotaLog = `download ${(() => { try { return new URL(destino).pathname.slice(0, 120); } catch (e) { return ''; } })()}`;
        for (let tentativa = 1; ; tentativa += 1) {
            const inicio = Date.now();
            let resposta = null;
            let erroRede = null;
            try {
                resposta = await fetch(destino, {
                    method: 'GET', timeout: tempoLimite,
                    headers: { Accept: 'application/xml, text/xml, */*', ...(mesmaApi ? { platform: PLATAFORMA, ...(await autenticacao()) } : {}) },
                });
            } catch (e) {
                if (e instanceof ErroAnyMarket) throw e;
                erroRede = e;
            }
            const duracaoMs = Date.now() - inicio;
            if (erroRede || (resposta && resposta.status >= 500)) {
                const motivo = erroRede ? (erroRede.type === 'request-timeout' ? 'tempo esgotado' : (erroRede.code || 'falha de rede')) : `HTTP ${resposta.status}`;
                registrarLog({ empresaId: conf.empresaId, metodo: 'GET', caminho: rotaLog, status: resposta ? resposta.status : 0, duracaoMs, tentativa, origem, erro: motivo });
                if (tentativa < 2) { await esperar(esperaAntes(tentativa)); continue; }
                throw new ErroAnyMarket(`não foi possível baixar o arquivo (${motivo})`, resposta ? resposta.status : 0, { rede: !resposta });
            }
            const conteudo = await resposta.text();
            registrarLog({ empresaId: conf.empresaId, metodo: 'GET', caminho: rotaLog, status: resposta.status, duracaoMs, tentativa, origem, ...(resposta.ok ? {} : { erro: `HTTP ${resposta.status}` }) });
            if (!resposta.ok) throw new ErroAnyMarket(`o link do arquivo respondeu ${resposta.status}`, resposta.status);
            return conteudo;
        }
    }

    return { chamar, baixar, conf };
}

module.exports = { criarCliente, chamadaPermitida, montarUrl, esperaAntes, mensagemDaAnyMarket, ErroAnyMarket, TENTATIVAS };
