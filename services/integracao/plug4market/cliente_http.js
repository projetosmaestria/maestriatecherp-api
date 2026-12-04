const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');

/*
 * Xkey Marketplace (hub Plug4Market) — cliente HTTP da API (produção: https://api.plug4market.com.br; a URL é da
 * configuração da empresa).
 *
 * Segurança:
 *   PLUG4MARKET_LIBERADO=S  libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nenhuma chamada
 *                           sai da máquina: a API de desenvolvimento e o demo usam o simulador (demo/plug4market_simulado.js).
 *                           As bases do servidor de testes têm acessos REAIS de produção: nunca ligue esta variável fora do
 *                           servidor de produção.
 *   Usuário, senha e tokens nunca vão para mensagens de erro nem para o log (services/integracao/plug4market/log.js).
 *
 * Autenticação (como o desktop, uIntegracaoPlug4Market.atualizarToken):
 *   1. POST /auth/login { login, password } → accessToken do usuário;
 *   2. GET  /stores/<CNPJ da empresa>/software-houses/<CNPJ da Xkey>/token?notEncoded=true (Bearer do passo 1)
 *      → { accessToken, refreshToken } da loja, válido por 23 h (como o desktop);
 *   3. renovação: POST /auth/refresh { refreshToken } → { accessToken, refreshToken }; recusada → login de novo.
 *   O token fica em memória por empresa e, quando a empresa é processada pela web, gravado cifrado (TOKEN_WEB). O refresh
 *   token do desktop (coluna REFRESH_TOKEN) só é usado quando a empresa é processada pela web (o desktop está parado);
 *   com o desktop processando, a web só faz login e não grava nada (o teste de conexão não mexe no token do desktop).
 *
 * Regras de chamada:
 *   - limite da Plug4Market: 100 requisições por minuto por loja — janela deslizante de 60 s por loja (CNPJ): a 101ª
 *     espera abrir vaga;
 *   - tempo limite por chamada (TEMPO_LIMITE_MS, PLUG4MARKET_TEMPO_LIMITE_MS);
 *   - 401: renova o token (refresh, depois login) e repete uma vez;
 *   - 429 (no status ou no corpo, como o desktop trata): espera o Retry-After (sem ele, 60 s) e repete;
 *   - 5xx e erro de rede: repete só consultas (GET), com espera crescente; gravação não é repetida (poderia gravar duas
 *     vezes) — o erro sobe para a fila decidir;
 *   - cada tentativa vira uma linha do log (método, caminho sem a query, status, duração, tentativa, erro mascarado).
 */

const URL_PRODUCAO = 'https://api.plug4market.com.br';
// CNPJ da Xkey como software house na Plug4Market (o mesmo do desktop); PLUG4MARKET_CNPJ_SOFTWARE_HOUSE troca, se preciso
const CNPJ_SOFTWARE_HOUSE_PADRAO = '15551588000149';
const TEMPO_LIMITE_MS = Number(process.env.PLUG4MARKET_TEMPO_LIMITE_MS) || 30000;
const TENTATIVAS = 4; // 1 + 3 repetições
const ESPERA_BASE_MS = 1000;
const ESPERA_429_MS = 60000;
const ESPERA_MAXIMA_MS = 120000;
const LIMITE_POR_MINUTO = 100;
const JANELA_MS = 60000;
const VALIDADE_TOKEN_MS = 23 * 3600 * 1000;
const MARGEM_TOKEN_MS = 5 * 60 * 1000; // renova 5 min antes de vencer

class ErroPlug4Market extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));
const cnpjSoftwareHouse = (env = process.env) => String(env.PLUG4MARKET_CNPJ_SOFTWARE_HOUSE || CNPJ_SOFTWARE_HOUSE_PADRAO).replace(/\D/g, '');

/** Chamada a este endereço é permitida neste servidor? (fora da máquina só com PLUG4MARKET_LIBERADO=S) */
function chamadaPermitida(url, env = process.env) {
    return enderecoLocal(url) || env.PLUG4MARKET_LIBERADO === 'S';
}

function montarUrl(base, caminho, query) {
    const url = new URL(`${String(base).replace(/\/+$/, '')}/${String(caminho).replace(/^\/+/, '')}`);
    Object.entries(query || {}).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') url.searchParams.append(k, String(v)); });
    return url.toString();
}

/** Mensagem da Plug4Market (message, error, errors[]) em texto curto. */
function mensagemDaApi(corpo, textoBruto = '') {
    if (corpo && typeof corpo === 'object') {
        const partes = [];
        if (corpo.message) partes.push(Array.isArray(corpo.message) ? corpo.message.join('; ') : String(corpo.message));
        else if (corpo.error && typeof corpo.error === 'string') partes.push(corpo.error);
        if (Array.isArray(corpo.errors)) partes.push(...corpo.errors.map((e) => (typeof e === 'string' ? e : e && (e.message || e.msg || JSON.stringify(e)))).filter(Boolean));
        if (partes.length) return partes.join('; ').slice(0, 300);
    }
    return String(textoBruto || '').slice(0, 200);
}

/** A resposta é 429 (no status ou no corpo — a Plug4Market às vezes devolve 200 com { status: 429 })? */
function eh429(status, corpo) {
    return status === 429 || (corpo && typeof corpo === 'object' && !Array.isArray(corpo) && String(corpo.status) === '429');
}

/** Espera antes da próxima tentativa (ms): Retry-After no 429 (sem ele, 60 s); senão crescente (1 s, 2 s, 4 s). */
function esperaAntes(tentativa, resposta, foi429 = false) {
    const cabecalho = resposta && resposta.headers && typeof resposta.headers.get === 'function' ? resposta.headers.get('retry-after') : null;
    const retry = cabecalho === null || cabecalho === undefined || String(cabecalho).trim() === '' ? NaN : Number(cabecalho);
    if (Number.isFinite(retry) && retry >= 0) return Math.min(ESPERA_MAXIMA_MS, retry * 1000);
    if (foi429) return ESPERA_429_MS;
    return Math.min(ESPERA_MAXIMA_MS, ESPERA_BASE_MS * (2 ** (tentativa - 1)));
}

// ------------------------------------------------------------------------------- limite de 100 por minuto por loja

const janelas = new Map(); // loja → [instantes das chamadas no último minuto]

/** Espera até haver vaga na janela de 60 s da loja e registra a chamada. */
async function aguardarVaga(loja, { agora = () => Date.now(), esperar = esperarPadrao, limite = LIMITE_POR_MINUTO, mapa = janelas } = {}) {
    const chave = String(loja || 'sem-loja');
    for (;;) {
        const t = agora();
        const lista = (mapa.get(chave) || []).filter((x) => t - x < JANELA_MS);
        if (lista.length < limite) {
            lista.push(t);
            mapa.set(chave, lista);
            return 0;
        }
        const espera = Math.max(1, JANELA_MS - (t - lista[0]) + 5);
        mapa.set(chave, lista);
        await esperar(espera);
    }
}

// ------------------------------------------------------------------------------------- cache do token por empresa

const tokens = new Map(); // `${prefixo}:${empresa}` → { accessToken, refreshToken, validade (ms), origem }

function chaveCache(conf, env = process.env) {
    let prefixo = env.DB_PREFIX || '';
    try { prefixo = require('../../../utils/banco_empresa').prefixo() || prefixo; } catch (e) { /* fora de requisição */ }
    return `${prefixo}:${Number(conf && conf.empresaId) || 0}`;
}
const tokenEmMemoria = (conf, env) => tokens.get(chaveCache(conf, env)) || null;
const esquecerToken = (conf, env) => tokens.delete(chaveCache(conf, env));

/**
 * Cliente de uma empresa. conf: configuração de configuracao.js (urlBase, usuario, senha, cnpjEmpresa, empresaId,
 * processadoPor, tokenWeb, validadeTokenWeb, tokenDesktop).
 * opcoes (testes e teste de conexão): { fetch, esperar, agora, registrarLog, origem, env, tempoLimiteMs, cache (Map),
 *   janelas (Map), persistir (grava o token obtido; padrão: só com a empresa processada pela web), salvarToken(fn),
 *   usarTokenDesktop (padrão: só com a empresa processada pela web) }.
 */
function criarCliente(conf, opcoes = {}) {
    const fetch = opcoes.fetch || fetchPadrao;
    const esperar = opcoes.esperar || esperarPadrao;
    const agora = opcoes.agora || (() => Date.now());
    const registrarLog = opcoes.registrarLog || logChamadas.registrar;
    const env = opcoes.env || process.env;
    const tempoLimite = opcoes.tempoLimiteMs || TEMPO_LIMITE_MS;
    const origem = opcoes.origem || null;
    const cache = opcoes.cache || tokens;
    const mapaJanelas = opcoes.janelas || janelas;
    const daWeb = conf && conf.processadoPor === 'WEB';
    const persistir = opcoes.persistir !== undefined ? !!opcoes.persistir : daWeb;
    const usarTokenDesktop = opcoes.usarTokenDesktop !== undefined ? !!opcoes.usarTokenDesktop : daWeb;
    const salvarToken = opcoes.salvarToken || ((empresaId, token, validade) => require('./configuracao').salvarTokenWeb(empresaId, token, validade));
    const loja = conf && (conf.cnpjEmpresa || `empresa-${conf.empresaId}`);
    const chave = (() => {
        let prefixo = env.DB_PREFIX || '';
        if (!opcoes.cache) { try { prefixo = require('../../../utils/banco_empresa').prefixo() || prefixo; } catch (e) { /* sem contexto */ } }
        return `${prefixo}:${Number(conf && conf.empresaId) || 0}`;
    })();
    let ultimaOrigemToken = null;

    function conferirAcesso() {
        if (!conf || !conf.urlBase) throw new ErroPlug4Market('O endereço da MaestriaTech Marketplace não foi configurado.', 0, { configuracao: true });
        if (!chamadaPermitida(conf.urlBase, env)) {
            throw new ErroPlug4Market('As chamadas à MaestriaTech Marketplace estão desligadas neste servidor (falta liberar no servidor da API: PLUG4MARKET_LIBERADO=S).', 0, { desligado: true });
        }
    }

    /** Uma requisição HTTP crua, com limite por loja, tempo limite e log. Devolve { status, json, texto, resposta } ou erro de rede. */
    async function requisitar(metodo, caminho, { query = null, corpo = undefined, bearer = null, rotaLog = null, tentativa = 1, binario = false } = {}) {
        const url = montarUrl(conf.urlBase, caminho, query);
        const h = { Accept: binario ? 'application/pdf, application/octet-stream, application/json' : 'application/json' };
        if (corpo !== undefined) h['Content-Type'] = 'application/json';
        if (bearer) h.Authorization = `Bearer ${bearer}`;
        await aguardarVaga(loja, { agora, esperar, mapa: mapaJanelas });
        const inicio = agora();
        let resposta;
        try {
            resposta = await fetch(url, { method: metodo, headers: h, timeout: tempoLimite, body: corpo !== undefined ? JSON.stringify(corpo) : undefined });
        } catch (e) {
            const motivo = e && e.type === 'request-timeout' ? 'tempo esgotado' : ((e && (e.code || e.message)) || 'erro de rede');
            registrarLog({ empresaId: conf.empresaId, metodo, caminho: rotaLog || caminho, status: 0, duracaoMs: agora() - inicio, tentativa, origem, erro: `sem resposta: ${motivo}` });
            return { rede: true, motivo };
        }
        let bruto = null;
        if (binario) bruto = typeof resposta.buffer === 'function' ? await resposta.buffer() : Buffer.from(await resposta.arrayBuffer());
        const textoResposta = binario ? bruto.toString('latin1') : await resposta.text();
        let json = null;
        try { json = textoResposta ? JSON.parse(textoResposta) : null; } catch (e) { json = null; }
        const status = resposta.status;
        const ok = resposta.ok && !eh429(status, json);
        registrarLog({
            empresaId: conf.empresaId, metodo, caminho: rotaLog || caminho, status: eh429(status, json) ? 429 : status, duracaoMs: agora() - inicio, tentativa, origem,
            erro: ok ? null : mensagemDaApi(json, textoResposta) || `HTTP ${status}`,
        });
        return { status: eh429(status, json) ? 429 : status, ok, json, texto: textoResposta, resposta, bruto };
    }

    /** Repete auth/consulta no 429 (todas) e no 5xx/rede (só se repetirSempre). */
    async function comRepeticao(fn, { repetirFalhas = true } = {}) {
        for (let tentativa = 1; ; tentativa += 1) {
            const r = await fn(tentativa);
            if (r.rede) {
                if (repetirFalhas && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa)); continue; }
                throw new ErroPlug4Market(`não foi possível conectar à MaestriaTech Marketplace (${r.motivo})`, 0, { rede: true });
            }
            if (r.status === 429 && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa, r.resposta, true)); continue; }
            if (r.status >= 500 && repetirFalhas && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa, r.resposta)); continue; }
            return r;
        }
    }

    function guardar(token, origemToken) {
        const t = { accessToken: token.accessToken, refreshToken: token.refreshToken || '', validade: agora() + VALIDADE_TOKEN_MS, origem: origemToken };
        cache.set(chave, t);
        ultimaOrigemToken = origemToken;
        return t;
    }

    async function persistirToken(t) {
        if (!persistir) return;
        try { await salvarToken(conf.empresaId, { accessToken: t.accessToken, refreshToken: t.refreshToken }, new Date(t.validade)); } catch (e) {
            console.error('[plug4market] não foi possível gravar o token:', e.message);
        }
    }

    /** POST /auth/refresh. null quando recusado (o chamador cai no login). */
    async function renovarPorRefresh(refreshToken) {
        const r = await comRepeticao((tentativa) => requisitar('POST', 'auth/refresh', { corpo: { refreshToken }, rotaLog: 'auth/refresh', tentativa }), { repetirFalhas: false });
        if (r.ok && r.json && r.json.accessToken) return { accessToken: String(r.json.accessToken), refreshToken: String(r.json.refreshToken || refreshToken) };
        if (r.status >= 500) throw new ErroPlug4Market(`a MaestriaTech Marketplace respondeu ${r.status} ao renovar o acesso: ${mensagemDaApi(r.json, r.texto)}`, r.status);
        return null;
    }

    /** Login do usuário + token da loja (CNPJ da empresa). */
    async function login() {
        if (!conf.usuario || !conf.senha) {
            throw new ErroPlug4Market('Informe o usuário e a senha da MaestriaTech Marketplace (o acesso gravado expirou ou ainda não foi feito).', 0, { configuracao: true, etapa: 'acesso' });
        }
        if (!conf.cnpjEmpresa) throw new ErroPlug4Market('A empresa não tem CNPJ cadastrado: a MaestriaTech Marketplace identifica a loja pelo CNPJ.', 0, { configuracao: true, etapa: 'loja' });
        const r = await comRepeticao((tentativa) => requisitar('POST', 'auth/login', { corpo: { login: conf.usuario, password: conf.senha }, rotaLog: 'auth/login', tentativa }), { repetirFalhas: false });
        if (!r.ok || !r.json || !r.json.accessToken) {
            if (r.status === 401 || r.status === 400 || r.status === 403 || r.status === 404) {
                throw new ErroPlug4Market('a MaestriaTech Marketplace recusou o usuário ou a senha', r.status, { etapa: 'login' });
            }
            throw new ErroPlug4Market(`a MaestriaTech Marketplace respondeu ${r.status} no login: ${mensagemDaApi(r.json, r.texto)}`, r.status, { etapa: 'login' });
        }
        const caminho = `stores/${conf.cnpjEmpresa}/software-houses/${cnpjSoftwareHouse(env)}/token`;
        const l = await comRepeticao((tentativa) => requisitar('GET', caminho, { query: { notEncoded: 'true' }, bearer: String(r.json.accessToken), rotaLog: 'stores/:cnpj/software-houses/:cnpj/token', tentativa }));
        if (!l.ok || !l.json || !l.json.accessToken) {
            if (l.status === 404 || l.status === 401 || l.status === 403) {
                throw new ErroPlug4Market('a MaestriaTech Marketplace não liberou a loja desta empresa para a MaestriaTech (confira se o CNPJ da empresa é o da loja e se a loja autorizou a MaestriaTech como software house)', l.status, { etapa: 'loja' });
            }
            throw new ErroPlug4Market(`a MaestriaTech Marketplace respondeu ${l.status} ao gerar o token da loja: ${mensagemDaApi(l.json, l.texto)}`, l.status, { etapa: 'loja' });
        }
        return { accessToken: String(l.json.accessToken), refreshToken: String(l.json.refreshToken || '') };
    }

    /** Obtém um token novo: refresh (memória → web → desktop, quando permitido) e, se recusado, login. */
    async function renovar({ semRefresh = false } = {}) {
        conferirAcesso();
        if (!semRefresh) {
            const emMemoria = cache.get(chave);
            const candidatos = [
                emMemoria && emMemoria.refreshToken,
                conf.tokenWeb && conf.tokenWeb.refreshToken,
                usarTokenDesktop ? conf.tokenDesktop && conf.tokenDesktop.refreshToken : null,
            ].filter(Boolean);
            for (const refresh of [...new Set(candidatos)]) {
                const novo = await renovarPorRefresh(refresh);
                if (novo) { const t = guardar(novo, 'refresh'); await persistirToken(t); return t; }
            }
        }
        const novo = await login();
        const t = guardar(novo, 'login');
        await persistirToken(t);
        return t;
    }

    /** Token válido da loja (memória → gravado pela web → renovação). */
    async function token() {
        const t = agora();
        const emMemoria = cache.get(chave);
        if (emMemoria && emMemoria.validade - MARGEM_TOKEN_MS > t) { ultimaOrigemToken = 'memoria'; return emMemoria.accessToken; }
        if (conf.tokenWeb && conf.tokenWeb.accessToken && conf.validadeTokenWeb && conf.validadeTokenWeb.getTime() - MARGEM_TOKEN_MS > t) {
            cache.set(chave, { ...conf.tokenWeb, validade: conf.validadeTokenWeb.getTime(), origem: 'gravado' });
            ultimaOrigemToken = 'gravado';
            return conf.tokenWeb.accessToken;
        }
        return (await renovar()).accessToken;
    }

    /** Uma chamada autenticada. Devolve o JSON (ou null sem corpo); com binario = true, { buffer, tipo } (ex.: PDF da etiqueta). Erro: ErroPlug4Market com status. */
    async function chamar(metodo, caminho, { query = null, corpo = undefined, binario = false } = {}) {
        const m = String(metodo || 'GET').toUpperCase();
        conferirAcesso();
        const rotaLog = `${caminho}${query && Object.keys(query).length ? '?f' : ''}`;
        let renovou = false;
        for (let tentativa = 1; ; tentativa += 1) {
            const bearer = await token();
            const r = await requisitar(m, caminho, { query, corpo, bearer, rotaLog, tentativa, binario });
            if (r.rede) {
                if (m === 'GET' && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa)); continue; }
                throw new ErroPlug4Market(`não foi possível conectar à MaestriaTech Marketplace (${r.motivo})`, 0, { rede: true });
            }
            if (r.ok) {
                if (!binario) return r.json;
                const tipo = r.resposta && r.resposta.headers && typeof r.resposta.headers.get === 'function' ? String(r.resposta.headers.get('content-type') || '') : '';
                return { buffer: r.bruto, tipo };
            }
            if (r.status === 401 && !renovou) {
                renovou = true;
                // Token recusado: some da memória, mas o refresh token dele ainda serve para a renovação
                const atual = cache.get(chave);
                if (atual) cache.set(chave, { ...atual, validade: 0 });
                await renovar();
                continue;
            }
            if (r.status === 429 && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa, r.resposta, true)); continue; }
            if (r.status >= 500 && m === 'GET' && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa, r.resposta)); continue; }
            if (r.status === 401) throw new ErroPlug4Market('a MaestriaTech Marketplace recusou o acesso (401) mesmo com um token novo', 401, { corpo: r.json });
            if (r.status === 429) throw new ErroPlug4Market('a MaestriaTech Marketplace continua recusando por excesso de requisições (429); tente de novo em alguns minutos', 429, { corpo: r.json });
            throw new ErroPlug4Market(`a MaestriaTech Marketplace respondeu ${r.status}: ${mensagemDaApi(r.json, r.texto) || `HTTP ${r.status}`}`, r.status, { corpo: r.json });
        }
    }

    return {
        chamar, token, renovar, conf,
        origemDoToken: () => ultimaOrigemToken,
        tokenAtual: () => cache.get(chave) || null,
    };
}

module.exports = {
    criarCliente, chamadaPermitida, montarUrl, mensagemDaApi, eh429, esperaAntes, aguardarVaga, cnpjSoftwareHouse,
    tokenEmMemoria, esquecerToken, ErroPlug4Market,
    URL_PRODUCAO, TENTATIVAS, LIMITE_POR_MINUTO, JANELA_MS, VALIDADE_TOKEN_MS,
};
