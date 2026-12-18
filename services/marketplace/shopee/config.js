const mlConfig = require('../mercado_livre/config');

/*
 * Conciliação marketplace — Shopee: configuração do aplicativo da Xkey na Shopee Open Platform (chamado 52493).
 *
 * Tudo vem do .env da instalação (um aplicativo só, da Xkey, para todas as empresas), lido a cada uso, nunca no
 * carregamento do arquivo. Todas são opcionais: sem elas a conexão da Shopee fica indisponível (503 com o aviso) e o
 * resto da API funciona normalmente.
 *
 *   SHOPEE_PARTNER_ID        Partner ID do aplicativo (console da Shopee Open Platform > App List)
 *   SHOPEE_PARTNER_KEY       Partner Key (assina todas as chamadas; nunca vai para log nem resposta). A Shopee pede a
 *                            troca a cada 180 dias: troque aqui e reinicie a API (os acessos das lojas continuam).
 *   SHOPEE_REDIRECT_URI      endereço HTTPS de retorno da autorização da loja, no domínio cadastrado no aplicativo
 *                            (ex.: https://api.xkey.com.br/conciliacao_marketplace/shopee/retorno)
 *   SHOPEE_API_URL           (opcional) padrão https://partner.shopeemobile.com; sandbox:
 *                            https://partner.test-stable.shopeemobile.com; simulador do demo: http://localhost:3096
 *   SHOPEE_LIBERADO=S        libera as chamadas à Shopee de verdade (sem ela, só o simulador local em localhost responde)
 *   SHOPEE_AGENDADO=S        liga a busca diária dos repasses (services/marketplace/shopee/cron.js; nunca com SAX_SEM_CRON)
 *   MARKETPLACE_CHAVE_CRIPTOGRAFIA, MARKETPLACE_INSTALACAO, MARKETPLACE_INSTALACOES: as mesmas do Mercado Livre
 *                            (mercado_livre/config.js). O retorno da Shopee de outra instalação é encaminhado para o
 *                            endereço dela trocando /mercado_livre/retorno por /shopee/retorno.
 */

const texto = (v) => String(v ?? '').trim();
const semBarraFinal = (v) => texto(v).replace(/\/+$/, '');

const PADRAO = { apiUrl: 'https://partner.shopeemobile.com' };

function ler(env = process.env) {
    const ml = mlConfig.ler(env);
    const instalacoes = {};
    for (const [nome, url] of Object.entries(ml.instalacoes)) instalacoes[nome] = url.replace(/\/mercado_livre\/retorno(\b|$)/, '/shopee/retorno');
    return {
        partnerId: texto(env.SHOPEE_PARTNER_ID),
        partnerKey: texto(env.SHOPEE_PARTNER_KEY),
        redirectUri: texto(env.SHOPEE_REDIRECT_URI),
        apiUrl: semBarraFinal(env.SHOPEE_API_URL) || PADRAO.apiUrl,
        liberado: env.SHOPEE_LIBERADO === 'S',
        agendado: env.SHOPEE_AGENDADO === 'S' && !env.SAX_SEM_CRON,
        instalacao: ml.instalacao,
        instalacoes,
    };
}

/** Endereço local (simulador): vale sem SHOPEE_LIBERADO. */
function enderecoLocal(url) {
    try {
        return ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
    } catch (e) {
        return false;
    }
}

/** O que falta para conectar lojas (lista vazia = pronto). Não revela valores. */
function pendencias(env = process.env) {
    const c = ler(env);
    const faltam = [];
    if (!/^\d+$/.test(c.partnerId)) faltam.push('SHOPEE_PARTNER_ID');
    if (!c.partnerKey) faltam.push('SHOPEE_PARTNER_KEY');
    if (!c.redirectUri) faltam.push('SHOPEE_REDIRECT_URI');
    else if (!mlConfig.urlSegura(c.redirectUri)) faltam.push('SHOPEE_REDIRECT_URI (precisa ser HTTPS)');
    if (!texto(env.MARKETPLACE_CHAVE_CRIPTOGRAFIA)) faltam.push('MARKETPLACE_CHAVE_CRIPTOGRAFIA');
    if (!c.liberado && !enderecoLocal(c.apiUrl)) faltam.push('SHOPEE_LIBERADO=S (ou SHOPEE_API_URL do simulador local)');
    return faltam;
}

module.exports = { ler, pendencias, enderecoLocal, urlSegura: mlConfig.urlSegura, PADRAO };
