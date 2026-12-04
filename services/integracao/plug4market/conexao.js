const { criarCliente, chamadaPermitida, ErroPlug4Market } = require('./cliente_http');

/*
 * Xkey Marketplace — "Testar conexão" (permissão 1014.06): só consultas (nada é gravado no marketplace).
 *   1. token da loja: login do usuário + token da loja pelo CNPJ da empresa (ou renovação pelo refresh token, quando a
 *      empresa é processada pela web e nada foi digitado na tela);
 *   2. GET /orders?status=CREATED&_page=1 — confere que o token da loja abre os pedidos.
 * Com a empresa processada pelo desktop, o teste só faz login e não grava o token (não mexe no token do desktop).
 * Devolve { ok, etapa?, motivo?, status?, token: { origem, validade }, pedidos_na_pagina, avisos }.
 */

const maiuscula = (t) => `${String(t).charAt(0).toUpperCase()}${String(t).slice(1)}`;

async function testarConexao(conf, opcoes = {}) {
    const avisos = [];
    if (!conf || !conf.urlBase) return { ok: false, etapa: 'acesso', motivo: 'Informe o endereço da MaestriaTech Marketplace.' };
    if (!(conf.usuario && conf.senha) && !(conf.tokenWeb && conf.tokenWeb.refreshToken) && !(conf.processadoPor === 'WEB' && conf.tokenDesktop && conf.tokenDesktop.refreshToken)) {
        return { ok: false, etapa: 'acesso', motivo: 'Informe o usuário e a senha da MaestriaTech Marketplace.' };
    }
    if (!chamadaPermitida(conf.urlBase, opcoes.env)) {
        return { ok: false, etapa: 'servidor', motivo: 'As chamadas à MaestriaTech Marketplace estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' };
    }
    const cliente = criarCliente(conf, { ...opcoes, origem: 'testar' });
    let validade = null;
    let origemToken = null;
    try {
        if (opcoes.forcarLogin) validade = (await cliente.renovar({ semRefresh: true })).validade;
        else { await cliente.token(); const t = cliente.tokenAtual(); validade = t ? t.validade : null; }
        origemToken = cliente.origemDoToken();
    } catch (erro) {
        if (!(erro instanceof ErroPlug4Market)) throw erro;
        return { ok: false, etapa: erro.etapa || (erro.status === 401 ? 'login' : 'conexao'), motivo: `${maiuscula(erro.message)}.`, status: erro.status };
    }
    let pedidos = null;
    try {
        const r = await cliente.chamar('GET', 'orders', { query: { status: 'CREATED', _page: 1 } });
        pedidos = r && Array.isArray(r.data) ? r.data.length : 0;
    } catch (erro) {
        if (!(erro instanceof ErroPlug4Market)) throw erro;
        return { ok: false, etapa: 'pedidos', motivo: `O acesso foi aceito, mas a consulta dos pedidos falhou: ${erro.message}.`, status: erro.status };
    }
    if (conf.processadoPor !== 'WEB') avisos.push('A integração desta empresa é processada pelo MaestriaTech desktop: o teste não gravou o token.');
    return {
        ok: true,
        token: { origem: origemToken, validade: validade ? new Date(validade).toISOString() : null },
        pedidos_na_pagina: pedidos,
        avisos,
    };
}

module.exports = { testarConexao };
