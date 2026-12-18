const crypto = require('crypto');
const http = require('../mercado_livre/http');
const config = require('./config');

/*
 * Conciliação marketplace — Shopee: chamada assinada à Open Platform v2 (única porta de saída para a Shopee).
 *
 * Toda chamada leva na query partner_id, timestamp (segundos) e sign = HMAC-SHA256 (hex minúsculo, Partner Key) de:
 *   pública (autorização, token):  partner_id + caminho + timestamp
 *   da loja:                        partner_id + caminho + timestamp + access_token + shop_id
 * e as da loja levam também access_token e shop_id. A resposta tem { error, message, request_id, response }: error
 * vazio é sucesso. O transporte, as novas tentativas (429/5xx) e o tempo limite são os de mercado_livre/http.js (nos
 * testes: http.usarTransporte). Partner Key e tokens nunca vão para mensagem de erro nem log.
 *
 *   await cliente.chamar({ caminho: '/api/v2/payment/get_escrow_list', query: {...}, loja: { acesso, shopId } })
 *   await cliente.chamar({ caminho: '/api/v2/auth/token/get', metodo: 'POST', corpo: {...} })   // pública
 */

class ErroShopee extends Error {
    constructor(mensagem, { status = 502, codigo = '', reautorizar = false, renovar = false } = {}) {
        super(mensagem);
        this.name = 'ErroShopee';
        this.status = status;
        this.codigo = codigo;
        this.reautorizar = reautorizar;
        this.renovar = renovar;
    }
}

/** Assinatura da chamada (função pura, conferida nos testes com o exemplo da documentação). */
function assinar({ partnerId, partnerKey, caminho, timestamp, acesso = '', shopId = '' }) {
    const base = `${partnerId}${caminho}${timestamp}${acesso || ''}${shopId || ''}`;
    return crypto.createHmac('sha256', String(partnerKey)).update(base).digest('hex');
}

function exigirConfiguracao(env) {
    const faltam = config.pendencias(env);
    if (faltam.length) {
        throw new ErroShopee(`A conexão com a Shopee ainda não está configurada no servidor da API (falta: ${faltam.join(', ')}). Avise o suporte da MaestriaTech.`, { status: 503 });
    }
    return config.ler(env);
}

/** URL assinada (sem chamar). */
function urlAssinada({ caminho, query = {}, loja = null, agora = Date.now(), env = process.env }) {
    const c = exigirConfiguracao(env);
    const timestamp = Math.floor(agora / 1000);
    const sign = assinar({ partnerId: c.partnerId, partnerKey: c.partnerKey, caminho, timestamp, acesso: loja && loja.acesso, shopId: loja && loja.shopId });
    const q = new URLSearchParams({ partner_id: c.partnerId, timestamp: String(timestamp), sign });
    if (loja) {
        q.set('access_token', String(loja.acesso));
        q.set('shop_id', String(loja.shopId));
    }
    for (const [k, v] of Object.entries(query)) {
        if (v === undefined || v === null || v === '') continue;
        q.set(k, Array.isArray(v) ? v.join(',') : String(v));
    }
    return `${c.apiUrl}${caminho}?${q.toString()}`;
}

// Códigos da Shopee que pedem renovar o acesso ou autorizar a loja de novo
const RENOVAR = new Set(['invalid_access_token', 'error_auth_token_expired', 'access_token_expired']);
const REAUTORIZAR = new Set(['invalid_refresh_token', 'error_invalid_refresh_token', 'refresh_token_expired', 'error_shop_not_authorized', 'invalid_shop_id', 'error_shop']);

function erroDaResposta(status, json) {
    const codigo = String((json && json.error) || '');
    const detalhe = String((json && json.message) || '').replace(/[A-Za-z0-9]{32,}/g, '***').slice(0, 200);
    const texto = `A Shopee respondeu ${codigo || status}${detalhe ? `: ${detalhe}` : ''}.`;
    if (RENOVAR.has(codigo)) return new ErroShopee(texto, { status: 409, codigo, renovar: true });
    if (REAUTORIZAR.has(codigo) || /refresh.?token/i.test(detalhe)) {
        return new ErroShopee('A Shopee recusou o acesso da loja: a autorização expirou ou foi cancelada. Conecte a loja de novo.', { status: 409, codigo, reautorizar: true });
    }
    if (codigo === 'error_sign' || codigo === 'error_partner') {
        return new ErroShopee('A Shopee recusou o aplicativo da MaestriaTech (partner id ou partner key). Avise o suporte da MaestriaTech.', { status: 503, codigo });
    }
    if (codigo === 'error_permission') return new ErroShopee(`${texto} O aplicativo da MaestriaTech não tem esta permissão na Shopee.`, { status: 503, codigo });
    return new ErroShopee(texto, { status: 502, codigo });
}

/**
 * Chama a Shopee. caminho: '/api/v2/...'; query: parâmetros da consulta; corpo: JSON (POST); loja: { acesso, shopId }
 * para as consultas da loja. tentativas: 1 nas chamadas que não podem ser repetidas às cegas (renovação do token).
 * Devolve o campo "response" (ou a resposta inteira quando não há "response", como no token).
 */
async function chamar({ caminho, metodo = 'GET', query = {}, corpo, loja = null, tentativas, agora = Date.now(), env = process.env }) {
    const url = urlAssinada({ caminho, query, loja, agora, env });
    let r;
    try {
        r = await http.requisitar({ metodo, url, json: corpo, ...(tentativas ? { tentativas } : {}) });
    } catch (erro) {
        if (erro instanceof http.ErroMarketplace) {
            if (erro.corpo && erro.corpo.error) throw erroDaResposta(erro.status, erro.corpo);
            throw new ErroShopee(erro.status ? `A Shopee respondeu ${erro.status}. Tente de novo em alguns minutos.` : 'Não foi possível falar com a Shopee (sem resposta).', { status: 502 });
        }
        throw erro;
    }
    const j = r.dados || {};
    if (j.error) throw erroDaResposta(r.status, j);
    return j.response !== undefined ? j.response : j;
}

module.exports = { assinar, urlAssinada, chamar, exigirConfiguracao, ErroShopee };
