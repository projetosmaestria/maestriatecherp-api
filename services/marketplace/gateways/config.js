const mlConfig = require('../mercado_livre/config');
const { enderecoLocal } = require('../shopee/config');

/*
 * Conciliação marketplace — Pagar.me e Mercado Pago (contas ligadas por chave da API, sem aplicativo da Xkey).
 * Documentação: docs/conciliacao_marketplace/07_pagarme_mercado_pago.md.
 *
 * A chave (Pagar.me) ou o access token (Mercado Pago) é de cada empresa e fica cifrado em marketplace_conta. O endereço da
 * API é fixo: nunca vem da tela nem do banco. No .env, tudo opcional e lido a cada uso:
 *
 *   PAGARME_LIBERADO=S, MERCADO_PAGO_LIBERADO=S   liberam as chamadas de verdade (sem elas, só o simulador em localhost)
 *   PAGARME_API_URL        (opcional) padrão https://api.pagar.me/core/v5; simulador do demo: http://localhost:3097/core/v5
 *   MERCADO_PAGO_API_URL   (opcional) padrão https://api.mercadopago.com; simulador do demo: http://localhost:3097
 *   PAGARME_AGENDADO=S, MERCADO_PAGO_AGENDADO=S   ligam a busca diária (cron.js; nunca com SAX_SEM_CRON)
 *   MARKETPLACE_CHAVE_CRIPTOGRAFIA                a mesma das outras contas do marketplace
 */

const texto = (v) => String(v ?? '').trim();

const PLATAFORMAS = {
    'PAGAR.ME': { nome: 'Pagar.me', env: 'PAGARME', apiUrl: 'https://api.pagar.me/core/v5', maxDias: 92, tabela: 'integracao_pagarme', coluna: 'TOKEN', credencial: 'a chave secreta' },
    MERCADO_PAGO: { nome: 'Mercado Pago', env: 'MERCADO_PAGO', apiUrl: mlConfig.PADRAO.apiMercadoPago, maxDias: 31, tabela: 'integracao_mercadopago', coluna: 'ACCESS_TOKEN', credencial: 'o access token' },
};

const ehGateway = (plataforma) => Object.prototype.hasOwnProperty.call(PLATAFORMAS, String(plataforma || ''));

function ler(plataforma, env = process.env) {
    const p = PLATAFORMAS[plataforma];
    if (!p) throw new Error(`Plataforma sem conexão por chave: ${plataforma}`);
    const apiUrl = texto(env[`${p.env}_API_URL`]).replace(/\/+$/, '') || p.apiUrl;
    return {
        ...p, plataforma, apiUrl, local: enderecoLocal(apiUrl),
        liberado: env[`${p.env}_LIBERADO`] === 'S',
        agendado: env[`${p.env}_AGENDADO`] === 'S' && !env.SAX_SEM_CRON,
    };
}

/** O que falta no servidor para usar a plataforma (lista vazia = pronto). Não revela valores. */
function pendencias(plataforma, env = process.env) {
    const c = ler(plataforma, env);
    const faltam = [];
    if (!texto(env.MARKETPLACE_CHAVE_CRIPTOGRAFIA)) faltam.push('MARKETPLACE_CHAVE_CRIPTOGRAFIA');
    if (!c.local && !mlConfig.urlSegura(c.apiUrl)) faltam.push(`${c.env}_API_URL (precisa ser HTTPS)`);
    if (!c.liberado && !c.local) faltam.push(`${c.env}_LIBERADO=S (ou ${c.env}_API_URL do simulador local)`);
    return faltam;
}

module.exports = { PLATAFORMAS, ehGateway, ler, pendencias };
