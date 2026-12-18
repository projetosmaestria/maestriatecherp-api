const { criarCliente, chamadaPermitida, ErroLojaIntegrada } = require('./cliente_http');
const { acessoCompleto } = require('./configuracao');

/*
 * Loja Integrada — "Testar conexão": só consultas (nada é gravado na loja).
 *   GET /v1/pedido/search/?limit=1   confere o acesso e conta os pedidos da loja
 *   GET /v1/situacao/                situações de pedido da loja (códigos usados na importação e no retorno)
 *   GET /v1/pagamento/               formas de pagamento da loja (códigos do de-para → tipo de recebimento)
 * Devolve { ok, etapa?, motivo?, pedidos_total, situacoes, formas_pagamento, avisos }.
 */

const texto = (v) => String(v ?? '').trim();

/** Lista { codigo, nome } de uma resposta da loja (objects[] ou lista simples). */
function listaCodigos(r) {
    const itens = Array.isArray(r) ? r : (r && Array.isArray(r.objects) ? r.objects : []);
    return itens.map((x) => ({ codigo: texto(x && (x.codigo || x.code || x.id)), nome: texto(x && (x.nome || x.name || x.codigo)), ativo: !(x && x.ativo === false) }))
        .filter((x) => x.codigo);
}

async function testarConexao(conf, opcoes = {}) {
    const avisos = [];
    if (!acessoCompleto(conf)) return { ok: false, etapa: 'acesso', motivo: 'Informe a chave da API e a chave da aplicação.' };
    if (!chamadaPermitida(conf.urlBase, opcoes.env)) {
        return { ok: false, etapa: 'servidor', motivo: 'As chamadas à Loja Integrada estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' };
    }
    const cliente = criarCliente(conf, { ...opcoes, origem: 'testar' });
    let busca;
    try {
        busca = await cliente.chamar('GET', 'pedido/search/', { query: { limit: 1 } });
    } catch (erro) {
        if (!(erro instanceof ErroLojaIntegrada)) throw erro;
        return { ok: false, etapa: [401, 403].includes(erro.status) ? 'autenticacao' : 'conexao', motivo: `${erro.message.charAt(0).toUpperCase()}${erro.message.slice(1)}.`, status: erro.status };
    }
    let situacoes = [];
    try {
        situacoes = listaCodigos(await cliente.chamar('GET', 'situacao/', { query: { limit: 100 } }));
    } catch (erro) {
        if (!(erro instanceof ErroLojaIntegrada)) throw erro;
        avisos.push(`Não foi possível ler as situações de pedido da loja: ${erro.message}.`);
    }
    let formas = [];
    try {
        formas = listaCodigos(await cliente.chamar('GET', 'pagamento/', { query: { limit: 100 } }));
    } catch (erro) {
        if (!(erro instanceof ErroLojaIntegrada)) throw erro;
        avisos.push(`Não foi possível ler as formas de pagamento da loja: ${erro.message}.`);
    }
    return {
        ok: true, pedidos_total: Number(busca && busca.meta && busca.meta.total_count) || 0, situacoes, formas_pagamento: formas, avisos,
    };
}

module.exports = { testarConexao, listaCodigos };
