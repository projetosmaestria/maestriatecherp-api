const { criarCliente, chamadaPermitida, ErroAnyMarket } = require('./cliente_http');
const { acessoCompleto } = require('./configuracao');

/*
 * AnyMarket — "Testar conexão": só consultas (nada é gravado nem confirmado na AnyMarket).
 *   GET /v2/orders?limit=1        confere o token e conta os pedidos da conta
 *   GET /v2/orders/feeds?limit=1  confere o acesso ao feed de pedidos (sem confirmar: o pedido continua na fila)
 * Devolve { ok, etapa?, motivo?, pedidos_total, feed_pendente, avisos }.
 */

async function testarConexao(conf, opcoes = {}) {
    const avisos = [];
    if (!acessoCompleto(conf)) return { ok: false, etapa: 'acesso', motivo: 'Informe o token da AnyMarket.' };
    if (!chamadaPermitida(conf.urlBase, opcoes.env)) {
        return { ok: false, etapa: 'servidor', motivo: 'As chamadas à AnyMarket estão desligadas neste servidor da API (liberação feita pelo suporte da MaestriaTech).' };
    }
    const cliente = criarCliente(conf, { ...opcoes, origem: 'testar' });
    let pedidos;
    try {
        pedidos = await cliente.chamar('GET', 'orders', { query: { limit: 1, offset: 0 } });
    } catch (erro) {
        if (!(erro instanceof ErroAnyMarket)) throw erro;
        return { ok: false, etapa: [401, 403].includes(erro.status) ? 'autenticacao' : 'conexao', motivo: `${erro.message.charAt(0).toUpperCase()}${erro.message.slice(1)}.`, status: erro.status };
    }
    let feed = null;
    try {
        const r = await cliente.chamar('GET', 'orders/feeds', { query: { limit: 1 } });
        feed = Array.isArray(r) ? r.length : 0;
    } catch (erro) {
        if (!(erro instanceof ErroAnyMarket)) throw erro;
        avisos.push(`Não foi possível ler o feed de pedidos: ${erro.message}.`);
    }
    const total = pedidos && pedidos.page ? Number(pedidos.page.totalElements) : (Array.isArray(pedidos && pedidos.content) ? pedidos.content.length : 0);
    return { ok: true, pedidos_total: Number(total) || 0, feed_pendente: feed !== null ? feed > 0 : null, avisos };
}

module.exports = { testarConexao };
