const cliente = require('./cliente');

/*
 * Conciliação marketplace — Shopee: leitura dos repasses da loja (v2.payment), sem banco.
 *
 *   await repasses.liberacoes(loja, { inicio, fim })   // [{ order_sn, payout_amount, escrow_release_time }]
 *   await repasses.detalhes(loja, ['2512...', ...])     // [{ order_sn, order_income: {...}, ... }]
 *   await repasses.carteira(loja, { inicio, fim })      // [{ transaction_id, transaction_type, amount, create_time, ... }]
 * loja: { acesso, shopId }; inicio/fim: 'AAAA-MM-DD' (dias de Brasília, inclusive).
 *
 * Limites (guia da Shopee e documentação de terceiros, a conferir no sandbox): no máximo 15 dias por consulta de lista,
 * páginas de 100, detalhe em lotes de até 50 (usamos 20). Período maior é dividido em janelas de 15 dias.
 */

const JANELA_S = 15 * 24 * 3600;
const PAGINA = 100;
const LOTE_DETALHE = 20;
const MAX_PAGINAS = 200;

/** 'AAAA-MM-DD' (Brasília) → segundos Unix do início do dia (ou do fim, com fimDoDia). */
function segundosDoDia(dia, fimDoDia = false) {
    const ms = Date.parse(`${dia}T${fimDoDia ? '23:59:59' : '00:00:00'}-03:00`);
    if (!Number.isFinite(ms)) throw new cliente.ErroShopee(`Data inválida: ${dia}.`, { status: 422 });
    return Math.floor(ms / 1000);
}

/** Janelas [de, ate] de no máximo 15 dias cobrindo o período (função pura). */
function janelas(inicio, fim) {
    const de = segundosDoDia(inicio);
    const ate = segundosDoDia(fim, true);
    if (ate < de) throw new cliente.ErroShopee('A data final é anterior à inicial.', { status: 422 });
    const lista = [];
    for (let a = de; a <= ate; a += JANELA_S) lista.push([a, Math.min(a + JANELA_S - 1, ate)]);
    return lista;
}

async function paginar(buscar, primeiraPagina) {
    const itens = [];
    for (let pagina = primeiraPagina, n = 0; n < MAX_PAGINAS; pagina++, n++) {
        const r = await buscar(pagina) || {};
        itens.push(...(r.lista || []));
        if (!r.more) return itens;
    }
    throw new cliente.ErroShopee('A Shopee devolveu páginas demais para o período: escolha um período menor.', { status: 422 });
}

/** Pedidos com o dinheiro liberado no período (get_escrow_list, páginas a partir de 1). */
async function liberacoes(loja, { inicio, fim }, { env = process.env } = {}) {
    const todos = [];
    for (const [de, ate] of janelas(inicio, fim)) {
        todos.push(...await paginar(async (pagina) => {
            const r = await cliente.chamar({
                caminho: '/api/v2/payment/get_escrow_list', loja, env,
                query: { release_time_from: de, release_time_to: ate, page_size: PAGINA, page_no: pagina },
            });
            return { lista: (r && r.escrow_list) || [], more: Boolean(r && r.more) };
        }, 1));
    }
    const vistos = new Set();
    return todos.filter((x) => x && x.order_sn && !vistos.has(x.order_sn) && vistos.add(x.order_sn));
}

/** Detalhe do repasse (order_income) de cada pedido, em lotes (get_escrow_detail_batch). */
async function detalhes(loja, pedidos, { env = process.env } = {}) {
    const lista = [...new Set((pedidos || []).map(String).filter(Boolean))];
    const saida = [];
    for (let i = 0; i < lista.length; i += LOTE_DETALHE) {
        const parte = lista.slice(i, i + LOTE_DETALHE);
        const r = await cliente.chamar({ caminho: '/api/v2/payment/get_escrow_detail_batch', metodo: 'POST', corpo: { order_sn_list: parte }, loja, env });
        const itens = Array.isArray(r) ? r : (r && (r.escrow_detail_list || r.order_income_list)) || [];
        for (const x of itens) {
            const d = x && x.escrow_detail ? x.escrow_detail : x;
            if (d && d.order_sn) saida.push(d);
        }
    }
    return saida;
}

/** Extrato da carteira da loja no período (get_wallet_transaction_list, páginas a partir de 0). */
async function carteira(loja, { inicio, fim }, { env = process.env } = {}) {
    const todos = [];
    for (const [de, ate] of janelas(inicio, fim)) {
        todos.push(...await paginar(async (pagina) => {
            const r = await cliente.chamar({
                caminho: '/api/v2/payment/get_wallet_transaction_list', loja, env,
                query: { create_time_from: de, create_time_to: ate, page_size: PAGINA, page_no: pagina },
            });
            return { lista: (r && r.transaction_list) || [], more: Boolean(r && r.more) };
        }, 0));
    }
    const vistos = new Set();
    return todos.filter((x) => {
        const id = x && (x.transaction_id ?? `${x.transaction_type}|${x.create_time}|${x.amount}|${x.order_sn || ''}`);
        if (vistos.has(id)) return false;
        vistos.add(id);
        return true;
    });
}

module.exports = { liberacoes, detalhes, carteira, janelas, segundosDoDia, LOTE_DETALHE };
