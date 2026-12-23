const fetchPadrao = require('node-fetch');
const logChamadas = require('./log');

/*
 * Tray — cliente HTTP da API da loja (developers.tray.com.br; URL por empresa, terminada em /web_api).
 *
 * O acesso vai na query (?access_token=), como a Tray exige: por isso a URL completa NUNCA entra em mensagem de erro nem
 * no log (log.js grava só o caminho). Quem dá e renova o acesso: acesso.js. 401 renova e repete a chamada uma vez.
 *
 * Segurança: TRAY_LIBERADO=S libera chamadas a endereço que não seja local (127.0.0.1/localhost). Sem ela, nenhuma chamada
 * sai da máquina: a API de desenvolvimento e o demo usam o simulador (demo/tray_simulado.js).
 *
 * Regras de chamada:
 *   - limites da Tray: 180 por minuto (pausa mínima de PAUSA_MS entre as chamadas da empresa) e 10 mil por dia por loja
 *     (limiteDoDia: a fila de produto, estoque e preço para perto do limite; os pedidos continuam);
 *   - 429: espera o Retry-After (sem ele, 31 s, como o desktop) e repete, em qualquer método;
 *   - 5xx e erro de rede: repete só consultas (GET); gravação não é repetida — sobe o erro para a fila decidir;
 *   - cada tentativa vira uma linha do log.
 */

const TEMPO_LIMITE_MS = Number(process.env.TRAY_TEMPO_LIMITE_MS) || 30000;
const TENTATIVAS = 4;
const ESPERA_BASE_MS = 1000;
const ESPERA_MAXIMA_MS = 60000;
const ESPERA_LIMITE_MS = 31000;
const PAUSA_MS = 350;
const POR_PAGINA = 50;
const MAX_PAGINAS = 100;
const LIMITE_DIA = Number(process.env.TRAY_LIMITE_DIA) || 9500;

class ErroTray extends Error {
    constructor(mensagem, status = 0, extra = {}) {
        super(mensagem);
        this.status = status;
        Object.assign(this, extra);
    }
}

const enderecoLocal = (url) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/i.test(String(url || ''));
const esperarPadrao = (ms) => new Promise((r) => setTimeout(r, ms));
const ultimas = new Map(); // endereço da loja → instante da última chamada (a pausa vale entre clientes da mesma loja)

function chamadaPermitida(url, env = process.env) {
    return enderecoLocal(url) || env.TRAY_LIBERADO === 'S';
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

/** Mensagem de erro da loja: causes (texto, lista ou { campo: [mensagens] }) e, sem elas, message ou name. */
function mensagemDaLoja(corpo) {
    if (!corpo || typeof corpo !== 'object') return '';
    const textos = [];
    const juntar = (v) => {
        if (typeof v === 'string' && v.trim()) textos.push(v.trim());
        else if (Array.isArray(v)) v.forEach(juntar);
        else if (v && typeof v === 'object') Object.values(v).forEach(juntar);
    };
    juntar(corpo.causes);
    if (textos.length) return [...new Set(textos)].join('; ').slice(0, 300);
    for (const k of ['message', 'error_description', 'error', 'name']) if (typeof corpo[k] === 'string' && corpo[k].trim()) return corpo[k].trim().slice(0, 300);
    return '';
}

/** Chamadas de hoje no limite diário da loja? */
async function limiteDoDia(empresaId, limite = LIMITE_DIA) {
    const { QueryTypes } = require('sequelize');
    const B = require('../../../utils/banco_empresa').banco('xlog');
    const [l] = await require('../../../databases/sq_principal').query(`SELECT COUNT(*) AS n FROM ${B}.log_tray WHERE EMPRESA_ID = :e AND DATA >= CURDATE() AND STATUS > 0`,
        { type: QueryTypes.SELECT, replacements: { e: Number(empresaId) || 0 } });
    return Number(l && l.n) >= limite;
}

/**
 * Cliente de uma empresa. conf: configuração de configuracao.js.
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
    const token = opcoes.token || ((o) => require('./acesso').obter(conf, { ...o, fetch, env, registrarLog }));

    /** Uma chamada. Devolve o JSON (ou null sem corpo). Erro: ErroTray com status (ou ErroAcesso, com o acesso vencido). */
    async function chamar(metodo, caminho, { query = null, corpo = undefined } = {}) {
        const m = String(metodo || 'GET').toUpperCase();
        if (!conf.urlBase) throw new ErroTray('o endereço da API da loja não foi informado na integração', 0, { configuracao: true });
        if (!chamadaPermitida(conf.urlBase, env)) {
            throw new ErroTray('as chamadas à Tray estão desligadas neste servidor (falta liberar no servidor da API: TRAY_LIBERADO=S)', 0, { desligado: true });
        }
        const rotaLog = `${String(caminho).replace(/^\/+/, '')}${query && Object.keys(query).length ? '?f' : ''}`;
        const rota = rotaLog.replace(/\?f$/, '');
        let acesso = await token({ forcar: false });
        let renovou = false;
        for (let tentativa = 1; ; tentativa += 1) {
            const falta = pausa - (Date.now() - (ultimas.get(conf.urlBase) || 0));
            if (falta > 0) await esperar(falta);
            ultimas.set(conf.urlBase, Date.now());
            const inicio = Date.now();
            let resposta = null;
            let erroRede = null;
            try {
                resposta = await fetch(montarUrl(conf.urlBase, caminho, { ...(query || {}), access_token: acesso }), {
                    method: m, timeout: tempoLimite,
                    headers: { Accept: 'application/json', ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}) },
                    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
                });
            } catch (e) {
                erroRede = e;
            }
            const duracaoMs = Date.now() - inicio;
            const log = (status, erro) => registrarLog({ empresaId: conf.empresaId, metodo: m, caminho: rotaLog, status, duracaoMs, tentativa, origem, erro });
            if (erroRede) {
                const motivo = erroRede.type === 'request-timeout' ? 'tempo esgotado' : (erroRede.code || 'falha de rede');
                log(0, `sem resposta: ${motivo}`);
                if (m === 'GET' && tentativa < TENTATIVAS) { await esperar(esperaAntes(tentativa)); continue; }
                throw new ErroTray(`não foi possível conectar à Tray (${motivo})`, 0, { rede: true });
            }
            const textoResposta = String(await resposta.text()).replace(/\u0000/g, '');
            let json = null;
            try { json = textoResposta ? JSON.parse(textoResposta) : null; } catch (e) { json = null; }
            if (resposta.ok) { log(resposta.status, null); return json; }
            const msg = mensagemDaLoja(json) || (textoResposta && !/^\s*</.test(textoResposta) ? textoResposta.slice(0, 200) : `HTTP ${resposta.status}`);
            log(resposta.status, msg);
            if (resposta.status === 401 && !renovou && conf.processadoPor === 'WEB') {
                renovou = true;
                acesso = await token({ forcar: true });
                continue;
            }
            const repetir = tentativa < TENTATIVAS && (resposta.status === 429 || (resposta.status >= 500 && m === 'GET'));
            if (repetir) { await esperar(esperaAntes(tentativa, resposta)); continue; }
            if (resposta.status === 401) throw new ErroTray(`a Tray recusou o acesso (401). ${require('./acesso').PEDIR_CODIGO}`, 401, { corpo: json, configuracao: true });
            if (resposta.status === 403) throw new ErroTray(`a Tray não permitiu a chamada (403): ${msg}`, 403, { corpo: json, mensagemLoja: msg });
            if (resposta.status === 429) throw new ErroTray('a Tray limitou as chamadas (429). Aguarde alguns minutos', 429, { corpo: json });
            if (resposta.status === 404) throw new ErroTray(`a Tray não encontrou ${rota} (404)`, 404, { corpo: json, mensagemLoja: 'não encontrado na loja' });
            throw new ErroTray(`a Tray respondeu ${resposta.status}: ${msg}`, resposta.status, { corpo: json, mensagemLoja: msg });
        }
    }

    /**
     * Lista paginada (GET com page=1, 2... e limit=50). chave: 'Orders' ('Order' dentro de cada item é aberto). Erro numa
     * página depois da primeira não perde o que já foi lido: devolve { itens, paginas, total, erro }.
     */
    async function listarPaginas(caminho, query = {}, chave = 'Orders', { maxPaginas = MAX_PAGINAS } = {}) {
        const itens = [];
        const dentro = chave.replace(/ies$/, 'y').replace(/uses$/, 'us').replace(/s$/, (s, i, t) => (t.endsWith('us') ? s : ''));
        let total = null;
        let pagina = 1;
        for (; pagina <= maxPaginas; pagina += 1) {
            let r;
            try {
                r = await chamar('GET', caminho, { query: { ...query, limit: POR_PAGINA, page: pagina } });
            } catch (erro) {
                if (!itens.length) throw erro;
                return { itens, paginas: pagina - 1, total, erro };
            }
            const lote = r && Array.isArray(r[chave]) ? r[chave] : [];
            if (r && r.paging && Number.isFinite(Number(r.paging.total))) total = Number(r.paging.total);
            itens.push(...lote.map((x) => (x && x[dentro] ? x[dentro] : x)));
            if (lote.length < POR_PAGINA || (total !== null && pagina * POR_PAGINA >= total)) { pagina += 1; break; }
        }
        return { itens, paginas: pagina - 1, total, erro: null };
    }

    return { chamar, listarPaginas, conf };
}

module.exports = { criarCliente, chamadaPermitida, montarUrl, esperaAntes, mensagemDaLoja, limiteDoDia, ErroTray, TENTATIVAS, POR_PAGINA, MAX_PAGINAS, ESPERA_LIMITE_MS, LIMITE_DIA };
