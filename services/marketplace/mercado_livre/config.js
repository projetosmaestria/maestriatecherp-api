/*
 * Conciliação marketplace (Mercado Livre / Mercado Pago) — configuração da aplicação da Xkey.
 *
 * Tudo vem do .env da instalação (a aplicação é uma só, da Xkey, para todas as empresas), lido a cada uso,
 * nunca no carregamento do arquivo. Todas são opcionais: sem elas a conexão fica indisponível (503 com o aviso)
 * e o resto da API funciona normalmente.
 *
 *   MERCADO_LIVRE_CLIENT_ID        Client_Id da aplicação no DevCenter do Mercado Livre (conta PJ da Xkey)
 *   MERCADO_LIVRE_CLIENT_SECRET    Secret_Key da aplicação (nunca vai para log nem resposta)
 *   MERCADO_LIVRE_REDIRECT_URI     URL de retorno HTTPS cadastrada na aplicação, idêntica (ex.:
 *                                  https://api.xkey.com.br/conciliacao_marketplace/mercado_livre/retorno)
 *   MARKETPLACE_CHAVE_CRIPTOGRAFIA chave AES-256 (32 bytes em base64 ou 64 caracteres hexadecimais) dos acessos
 *                                  guardados no banco e da assinatura do "state"; fora do banco e do código
 *   MARKETPLACE_CHAVE_ANTERIOR     (opcional) chave anterior, só para ler o que foi gravado antes de uma troca
 *   MARKETPLACE_INSTALACAO         nome desta instalação no "state" (padrão: central)
 *   MARKETPLACE_INSTALACOES        (só na instalação que recebe o retorno) para onde encaminhar o retorno das
 *                                  outras instalações: "nome=https://api.cliente.com.br/conciliacao_marketplace/mercado_livre/retorno;..."
 *   MERCADO_LIVRE_AUTH_URL         (opcional) padrão https://auth.mercadolivre.com.br/authorization
 *   MERCADO_LIVRE_API_URL          (opcional) padrão https://api.mercadolibre.com
 *   MERCADO_PAGO_API_URL           (opcional) padrão https://api.mercadopago.com
 */

const texto = (v) => String(v ?? '').trim();
const semBarraFinal = (v) => texto(v).replace(/\/+$/, '');

const PADRAO = {
    authUrl: 'https://auth.mercadolivre.com.br/authorization',
    apiMercadoLivre: 'https://api.mercadolibre.com',
    apiMercadoPago: 'https://api.mercadopago.com',
};

function ler(env = process.env) {
    return {
        clientId: texto(env.MERCADO_LIVRE_CLIENT_ID),
        clientSecret: texto(env.MERCADO_LIVRE_CLIENT_SECRET),
        redirectUri: texto(env.MERCADO_LIVRE_REDIRECT_URI),
        authUrl: semBarraFinal(env.MERCADO_LIVRE_AUTH_URL) || PADRAO.authUrl,
        apiMercadoLivre: semBarraFinal(env.MERCADO_LIVRE_API_URL) || PADRAO.apiMercadoLivre,
        apiMercadoPago: semBarraFinal(env.MERCADO_PAGO_API_URL) || PADRAO.apiMercadoPago,
        instalacao: texto(env.MARKETPLACE_INSTALACAO) || 'central',
        instalacoes: lerInstalacoes(env.MARKETPLACE_INSTALACOES),
    };
}

/** "nome=url;nome2=url2" → { nome: url }. Só aceita https (ou http em localhost, para desenvolvimento). */
function lerInstalacoes(valor) {
    const mapa = {};
    for (const parte of texto(valor).split(/[;\n]/)) {
        const i = parte.indexOf('=');
        if (i <= 0) continue;
        const nome = parte.slice(0, i).trim();
        const url = parte.slice(i + 1).trim();
        if (/^[a-z0-9_.-]{1,40}$/i.test(nome) && urlSegura(url)) mapa[nome] = url;
    }
    return mapa;
}

function urlSegura(url) {
    try {
        const u = new URL(url);
        return u.protocol === 'https:' || (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname));
    } catch (e) {
        return false;
    }
}

/** O que falta para conectar contas (lista vazia = pronto). Não revela valores. */
function pendencias(env = process.env) {
    const c = ler(env);
    const faltam = [];
    if (!c.clientId) faltam.push('MERCADO_LIVRE_CLIENT_ID');
    if (!c.clientSecret) faltam.push('MERCADO_LIVRE_CLIENT_SECRET');
    if (!c.redirectUri) faltam.push('MERCADO_LIVRE_REDIRECT_URI');
    else if (!urlSegura(c.redirectUri)) faltam.push('MERCADO_LIVRE_REDIRECT_URI (precisa ser HTTPS)');
    if (!texto(env.MARKETPLACE_CHAVE_CRIPTOGRAFIA)) faltam.push('MARKETPLACE_CHAVE_CRIPTOGRAFIA');
    return faltam;
}

module.exports = { ler, lerInstalacoes, urlSegura, pendencias, PADRAO };
