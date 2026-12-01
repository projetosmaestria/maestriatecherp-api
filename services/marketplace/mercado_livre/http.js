const fetch = require('node-fetch');

/*
 * Conciliação marketplace — única porta de saída para as APIs do Mercado Livre e do Mercado Pago.
 *
 * Todas as chamadas externas passam por requisitar(). Nos testes o transporte é trocado por um falso:
 *   http.usarTransporte(async ({ metodo, url, headers, corpo }) => ({ status: 200, headers: {}, corpo: '{"ok":1}' }));
 *   http.restaurarTransporte();
 *
 * Regras:
 *   - token só no header Authorization (nunca na URL) e nunca em mensagem de erro ou log;
 *   - 429 e 5xx: novas tentativas com espera exponencial e variação aleatória (ou o Retry-After), como pedem as
 *     duas documentações; 206 do faturamento ("conteúdo parcial") também é tentado de novo;
 *   - tempo limite por requisição.
 */

const TEMPO_LIMITE_MS = 60000;
const TENTATIVAS = 4;
const ESPERA_BASE_MS = 800;

class ErroMarketplace extends Error {
    /** status: HTTP da API externa (0 = sem resposta); codigo: campo "error" da resposta, quando houver */
    constructor(mensagem, { status = 0, codigo = '', corpo = null } = {}) {
        super(mensagem);
        this.name = 'ErroMarketplace';
        this.status = status;
        this.codigo = codigo;
        this.corpo = corpo;
    }
}

async function transportePadrao({ metodo, url, headers, corpo, tempoLimite }) {
    const resposta = await fetch(url, { method: metodo, headers, body: corpo, timeout: tempoLimite });
    const buffer = await resposta.buffer();
    const cab = {};
    resposta.headers.forEach((valor, nome) => { cab[nome.toLowerCase()] = valor; });
    return { status: resposta.status, headers: cab, corpo: buffer };
}

let transporte = transportePadrao;
let esperar = (ms) => new Promise((r) => setTimeout(r, ms));

const usarTransporte = (fn) => { transporte = fn; };
const restaurarTransporte = () => { transporte = transportePadrao; };
/** Nos testes: não esperar de verdade entre as tentativas. */
const usarEspera = (fn) => { esperar = fn; };
const restaurarEspera = () => { esperar = (ms) => new Promise((r) => setTimeout(r, ms)); };

const paraTexto = (corpo) => (Buffer.isBuffer(corpo) ? corpo.toString('utf8') : String(corpo ?? ''));

function lerJson(corpo) {
    const t = paraTexto(corpo);
    if (!t.trim()) return null;
    try { return JSON.parse(t); } catch (e) { return null; }
}

function esperaDaTentativa(tentativa, headers) {
    const retryAfter = Number(headers && headers['retry-after']);
    if (Number.isFinite(retryAfter) && retryAfter > 0) return Math.min(retryAfter, 60) * 1000;
    const base = ESPERA_BASE_MS * 2 ** (tentativa - 1);
    return Math.round(base / 2 + Math.random() * base);
}

/** Mensagem segura (sem token) da resposta de erro da API externa. */
function mensagemDoErro(status, json) {
    const partes = [];
    if (json && typeof json === 'object') {
        if (json.message) partes.push(String(json.message));
        if (json.error && json.error !== json.message) partes.push(String(json.error));
    }
    const detalhe = partes.join(' - ').slice(0, 200);
    return `A API do marketplace respondeu ${status}${detalhe ? `: ${detalhe}` : ''}.`;
}

/**
 * Faz a requisição. Opções:
 *   metodo, url, token (Bearer), headers, json (corpo JSON), form (objeto → x-www-form-urlencoded),
 *   resposta: 'json' (padrão) | 'texto' | 'buffer', aceitar: lista de status tratados como sucesso além de 2xx,
 *   tentativas, tempoLimite
 * Devolve { status, headers, dados }.
 */
async function requisitar({
    metodo = 'GET', url, token = '', headers = {}, json, form, resposta = 'json', aceitar = [],
    tentativas = TENTATIVAS, tempoLimite = TEMPO_LIMITE_MS,
}) {
    const cab = { Accept: resposta === 'json' ? 'application/json' : '*/*', ...headers };
    if (token) cab.Authorization = `Bearer ${token}`;
    let corpo;
    if (json !== undefined) {
        cab['Content-Type'] = 'application/json';
        corpo = JSON.stringify(json);
    } else if (form !== undefined) {
        cab['Content-Type'] = 'application/x-www-form-urlencoded';
        corpo = new URLSearchParams(Object.entries(form).filter(([, v]) => v !== undefined && v !== null && v !== '')).toString();
    }

    let ultimo = null;
    for (let tentativa = 1; tentativa <= tentativas; tentativa++) {
        let r;
        try {
            r = await transporte({ metodo, url, headers: cab, corpo, tempoLimite });
        } catch (erro) {
            ultimo = new ErroMarketplace('Não foi possível falar com a API do marketplace (sem resposta).', { status: 0 });
            if (tentativa < tentativas) { await esperar(esperaDaTentativa(tentativa)); continue; }
            throw ultimo;
        }
        const repetir = r.status === 429 || r.status >= 500 || (r.status === 206 && !aceitar.includes(206));
        if (repetir && tentativa < tentativas) {
            await esperar(esperaDaTentativa(tentativa, r.headers));
            continue;
        }
        const ok = (r.status >= 200 && r.status < 300 && r.status !== 206) || aceitar.includes(r.status);
        if (!ok) {
            const j = lerJson(r.corpo);
            throw new ErroMarketplace(mensagemDoErro(r.status, j), { status: r.status, codigo: j && j.error ? String(j.error) : '', corpo: j });
        }
        let dados;
        if (resposta === 'buffer') dados = Buffer.isBuffer(r.corpo) ? r.corpo : Buffer.from(paraTexto(r.corpo));
        else if (resposta === 'texto') dados = paraTexto(r.corpo);
        else dados = lerJson(r.corpo);
        return { status: r.status, headers: r.headers || {}, dados };
    }
    throw ultimo || new ErroMarketplace('Falha ao falar com a API do marketplace.');
}

module.exports = { requisitar, usarTransporte, restaurarTransporte, usarEspera, restaurarEspera, ErroMarketplace };
