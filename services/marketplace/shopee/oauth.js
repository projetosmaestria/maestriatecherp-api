const cliente = require('./cliente');
const estado = require('../mercado_livre/estado');

/*
 * Conciliação marketplace — Shopee: autorização da loja (Open Platform v2).
 *
 *   const { url, state } = oauth.urlAutorizacao({ cnpj, empresaId, usuarioId, apelido, retorno })
 *   const token = await oauth.trocarCodigo(code, shopId)   // { acesso, renovacao, expiraEm, escopos, usuarioExternoId }
 *   const novo  = await oauth.renovar(refreshToken, { shopId })
 *   const loja  = await oauth.lojaAtual({ acesso, shopId }) // { id, apelido }
 *
 * Fluxo (guia da Shopee Brasil, docs/conciliacao_marketplace/05_shopee_levantamento.md, seção 4): link assinado
 * /api/v2/shop/auth_partner com o endereço de retorno → o vendedor entra na Shopee e autoriza → a Shopee volta ao
 * endereço com code (uso único, 10 min) e shop_id → /api/v2/auth/token/get dá o acesso (4 h) e a renovação (30 dias,
 * de uso único: grave sempre a nova) por loja. A autorização vale até 365 dias. O "state" assinado (mercado_livre/
 * estado.js: empresa, usuário, instalação, 15 min) vai na query do endereço de retorno, que a Shopee devolve como está.
 */

const VALIDADE_PADRAO_S = 4 * 3600;

/** URL para o navegador do vendedor autorizar a loja. */
function urlAutorizacao({ cnpj, empresaId, usuarioId, apelido = '', retorno = '' }, { agora = Date.now(), env = process.env } = {}) {
    const c = cliente.exigirConfiguracao(env);
    const state = estado.criar({ cnpj, empresaId, usuarioId, instalacao: c.instalacao, apelido, retorno }, { agora, env });
    const destino = new URL(c.redirectUri);
    destino.searchParams.set('state', state);
    const url = cliente.urlAssinada({ caminho: '/api/v2/shop/auth_partner', query: { redirect: destino.toString() }, agora, env });
    return { url, state };
}

/** Resposta do token → dados a gravar (os tokens ainda em texto: quem grava criptografa). */
function normalizarToken(r, shopId, agora = Date.now()) {
    if (!r || !r.access_token) throw new cliente.ErroShopee('A Shopee não devolveu o acesso da loja.', { status: 502 });
    const segundos = Number(r.expire_in) > 0 ? Number(r.expire_in) : VALIDADE_PADRAO_S;
    return {
        acesso: String(r.access_token),
        renovacao: r.refresh_token ? String(r.refresh_token) : '',
        expiraEm: new Date(agora + segundos * 1000),
        escopos: '',
        usuarioExternoId: String(shopId || r.shop_id || ''),
    };
}

/** Troca o código do retorno pelo acesso da loja. */
async function trocarCodigo(code, shopId, { agora = Date.now(), env = process.env } = {}) {
    if (!code) throw new cliente.ErroShopee('O retorno da autorização veio sem o código.', { status: 400 });
    if (!/^\d{1,20}$/.test(String(shopId || ''))) {
        throw new cliente.ErroShopee('O retorno da Shopee não informou a loja (shop_id). Autorize uma loja, não a conta principal.', { status: 400 });
    }
    const c = cliente.exigirConfiguracao(env);
    const r = await cliente.chamar({
        caminho: '/api/v2/auth/token/get', metodo: 'POST', tentativas: 1, agora, env,
        corpo: { code: String(code), shop_id: Number(shopId), partner_id: Number(c.partnerId) },
    });
    const token = normalizarToken(r, shopId, agora);
    if (!token.renovacao) throw new cliente.ErroShopee('A Shopee não devolveu a renovação do acesso.', { status: 502 });
    return token;
}

/**
 * Renova o acesso. A renovação usada deixa de valer: grave a nova na mesma transação (contas.acessoValido).
 * Recusa da Shopee = autorizar a loja de novo (reautorizar).
 */
async function renovar(refreshToken, { shopId, agora = Date.now(), env = process.env } = {}) {
    if (!refreshToken || !shopId) {
        throw new cliente.ErroShopee('A loja não tem a renovação do acesso gravada. Conecte a loja de novo.', { status: 409, reautorizar: true });
    }
    const c = cliente.exigirConfiguracao(env);
    let r;
    try {
        r = await cliente.chamar({
            caminho: '/api/v2/auth/access_token/get', metodo: 'POST', tentativas: 1, agora, env,
            corpo: { refresh_token: String(refreshToken), shop_id: Number(shopId), partner_id: Number(c.partnerId) },
        });
    } catch (erro) {
        if (erro instanceof cliente.ErroShopee && (erro.codigo === 'error_auth' || erro.codigo === 'error_param')) erro.reautorizar = true;
        throw erro;
    }
    const token = normalizarToken(r, shopId, agora);
    if (!token.renovacao) token.renovacao = String(refreshToken);
    return token;
}

/** Nome da loja autorizada. */
async function lojaAtual({ acesso, shopId }, { env = process.env } = {}) {
    const r = await cliente.chamar({ caminho: '/api/v2/shop/get_shop_info', loja: { acesso, shopId }, env });
    return { id: String(shopId), apelido: String((r && r.shop_name) || '').slice(0, 100) };
}

module.exports = { urlAutorizacao, trocarCodigo, renovar, lojaAtual, normalizarToken, ErroShopee: cliente.ErroShopee };
