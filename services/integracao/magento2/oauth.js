const crypto = require('crypto');

/*
 * Magento 2 — assinatura OAuth 1.0a (RFC 5849) das chamadas REST com as 4 chaves da integração (consumer key/secret,
 * access token/token secret). O Magento 2.4 aceita HMAC-SHA256 (padrão aqui) e HMAC-SHA1.
 *
 * Base da assinatura: MÉTODO & url-base codificada & parâmetros normalizados (query + oauth_* + corpo de formulário,
 * ordenados por nome e valor, codificados pela RFC 3986). Corpo JSON não entra na assinatura.
 * Sem dependência de banco: testado com o vetor conhecido da documentação do Twitter (HMAC-SHA1).
 */

/** Codificação da RFC 3986 (encodeURIComponent deixa ! * ' ( ) sem codificar). */
const codificar = (v) => encodeURIComponent(String(v ?? '')).replace(/[!*'()]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** URL base (sem query nem fragmento), esquema e host em minúsculas, sem a porta padrão. */
function urlBase(url) {
    const u = new URL(url);
    const porta = u.port && !((u.protocol === 'http:' && u.port === '80') || (u.protocol === 'https:' && u.port === '443')) ? `:${u.port}` : '';
    return `${u.protocol.toLowerCase()}//${u.hostname.toLowerCase()}${porta}${u.pathname}`;
}

/** Pares [nome, valor] da query da URL (decodificados). */
function paresDaQuery(url) {
    const u = new URL(url);
    const pares = [];
    u.searchParams.forEach((valor, nome) => pares.push([nome, valor]));
    return pares;
}

function textoBase(metodo, url, pares) {
    const normalizados = pares.map(([k, v]) => [codificar(k), codificar(v)])
        .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : (a[0] < b[0] ? -1 : 1)))
        .map(([k, v]) => `${k}=${v}`).join('&');
    return [String(metodo).toUpperCase(), codificar(urlBase(url)), codificar(normalizados)].join('&');
}

/**
 * Cabeçalho Authorization OAuth. chaves: { consumerKey, consumerSecret, accessToken, tokenSecret }.
 * opcoes: { metodoAssinatura ('HMAC-SHA256' | 'HMAC-SHA1'), nonce, timestamp, formulario (pares do corpo x-www-form-urlencoded) }.
 * Devolve { cabecalho, base, assinatura }.
 */
function assinar(metodo, url, chaves, opcoes = {}) {
    const metodoAssinatura = opcoes.metodoAssinatura || 'HMAC-SHA256';
    const algoritmo = metodoAssinatura === 'HMAC-SHA1' ? 'sha1' : 'sha256';
    const oauth = {
        oauth_consumer_key: chaves.consumerKey,
        oauth_nonce: opcoes.nonce || crypto.randomBytes(16).toString('hex'),
        oauth_signature_method: metodoAssinatura,
        oauth_timestamp: String(opcoes.timestamp || Math.floor(Date.now() / 1000)),
        oauth_token: chaves.accessToken,
        oauth_version: '1.0',
    };
    const formulario = Object.entries(opcoes.formulario || {});
    const base = textoBase(metodo, url, [...paresDaQuery(url), ...formulario, ...Object.entries(oauth)]);
    const chave = `${codificar(chaves.consumerSecret)}&${codificar(chaves.tokenSecret)}`;
    const assinatura = crypto.createHmac(algoritmo, chave).update(base).digest('base64');
    const campos = { ...oauth, oauth_signature: assinatura };
    const cabecalho = `OAuth ${Object.keys(campos).sort().map((k) => `${codificar(k)}="${codificar(campos[k])}"`).join(', ')}`;
    return { cabecalho, base, assinatura };
}

/** Lê o cabeçalho OAuth (usado pelo simulador para conferir a assinatura). */
function lerCabecalho(texto) {
    const s = String(texto || '').replace(/^OAuth\s+/i, '');
    const campos = {};
    for (const parte of s.split(/,\s*/)) {
        const m = parte.match(/^([^=]+)="([^"]*)"$/);
        if (m) campos[decodeURIComponent(m[1].trim())] = decodeURIComponent(m[2]);
    }
    return campos;
}

/** Confere uma assinatura recebida (simulador). */
function conferir(metodo, url, cabecalho, chaves) {
    const c = lerCabecalho(cabecalho);
    if (!c.oauth_signature || c.oauth_consumer_key !== chaves.consumerKey || c.oauth_token !== chaves.accessToken) return false;
    const { assinatura } = assinar(metodo, url, chaves, { metodoAssinatura: c.oauth_signature_method, nonce: c.oauth_nonce, timestamp: c.oauth_timestamp });
    const a = Buffer.from(assinatura); const b = Buffer.from(c.oauth_signature);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { assinar, conferir, lerCabecalho, textoBase, codificar, urlBase };
