/*
 * Conciliação marketplace — Shopee: repasse e carteira → movimentos de marketplace_movimento (funções puras).
 *
 * Decisões de 17/12/2026 (chamado 52493, docs/conciliacao_marketplace/06_shopee_api.md):
 *   - Venda = um movimento "venda" por pedido liberado (GRUPO = order_sn, data = escrow_release_time). O crédito leva o
 *     valor liberado (escrow_amount) mais as taxas que vêm em movimento próprio e a devolução; o resto do motor
 *     (mercado_livre/conciliacao.js) é o mesmo do Mercado Livre.
 *   - Taxas líquidas (net_commission_fee, net_service_fee: já com a parte do desconto Pix devolvida pela Shopee) e o
 *     desconto Pix como "desconto" da venda (CUPOM_VENDEDOR negativo). Assim o valor do título é o "Total global" da
 *     Shopee (Valor Total − Pix); quando o título do SAX está pelo Valor Total, o motor baixa pelo preço cheio e lança
 *     o Pix como despesa (parâmetro "cupom"), como o custo de desconto do Mercado Livre.
 *   - Comissão → TARIFA_MARKETPLACE; frete pago pelo vendedor → TARIFA_FRETE; imposto retido → IMPOSTOS; taxa de
 *     serviço, de transação e afiliados → movimentos próprios do pedido (tipos taxa_servico, taxa_transacao,
 *     afiliados), porque não têm coluna. order_income inteiro fica em DADOS.
 *   - Bruto = crédito + comissão + frete + impostos + Pix: fecha sempre com o líquido; a conferência com o valor pago
 *     pelo comprador (buyer_total_amount) vai em DADOS.conferencia.
 *   - Devolução (seller_return_refund) → movimento "devolucao" do pedido: o motor deixa a venda em Devolvida /
 *     Devolução parcial, sem baixa automática. Pedido cancelado não é liberado e não aparece.
 *   - Carteira: saque criado (201) = débito "saque" e saque cancelado (203) = crédito "saque"; o concluído (202) é só
 *     a situação do mesmo saque. Liberação do pedido (101/102) já vem pelo repasse e fica de fora. O resto (ajustes,
 *     anúncios, etc.) vira "ajuste" sem grupo, em "Outros movimentos". Tudo a confirmar no sandbox da Shopee.
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const num = (...vals) => {
    for (const v of vals) if (v !== undefined && v !== null && v !== '' && Number.isFinite(Number(v))) return Number(v);
    return 0;
};

/** Segundos Unix → 'AAAA-MM-DD HH:MM:SS' de Brasília. */
function dataLocal(segundos) {
    const s = Number(segundos);
    if (!(s > 0)) return null;
    return new Date(s * 1000 - 3 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

/** Valores do order_income usados na conciliação (positivos = custo do vendedor). */
function valoresDoRepasse(oi = {}) {
    const frete = num(oi.final_shipping_fee) < 0 ? -num(oi.final_shipping_fee) : 0;
    return {
        liberado: r2(num(oi.escrow_amount)),
        comissao: r2(Math.abs(num(oi.net_commission_fee, oi.commission_fee))),
        taxaServico: r2(Math.abs(num(oi.net_service_fee, oi.service_fee))),
        taxaTransacao: r2(Math.abs(num(oi.seller_transaction_fee))),
        afiliados: r2(Math.abs(num(oi.order_ams_commission_fee))),
        frete: r2(frete + Math.abs(num(oi.reverse_shipping_fee))),
        impostos: r2(Math.abs(num(oi.escrow_tax))),
        pix: r2(Math.abs(num(oi.pix_discount))),
        devolucao: r2(Math.abs(num(oi.seller_return_refund))),
        pagoComprador: r2(num(oi.buyer_total_amount)),
    };
}

/**
 * Movimentos de um pedido liberado. liberacao: item de get_escrow_list ({ order_sn, payout_amount,
 * escrow_release_time }); detalhe: get_escrow_detail ({ order_sn, order_income, ... }).
 */
function movimentosDoPedido(liberacao, detalhe) {
    const pedido = String((liberacao && liberacao.order_sn) || (detalhe && detalhe.order_sn) || '').trim();
    if (!pedido) return [];
    const oi = (detalhe && detalhe.order_income) || {};
    const v = valoresDoRepasse(oi);
    if (!(detalhe && detalhe.order_income)) v.liberado = r2(num(liberacao && liberacao.payout_amount));
    const data = dataLocal(liberacao && liberacao.escrow_release_time) || dataLocal(oi.escrow_release_time);
    const comum = { grupo: pedido, pedidoExterno: pedido, dataLiberacao: data, moeda: 'BRL', tipoRegistro: 'escrow' };
    const taxas = [
        ['taxa_servico', v.taxaServico, 'Taxa de serviço'],
        ['taxa_transacao', v.taxaTransacao, 'Taxa de transação'],
        ['afiliados', v.afiliados, 'Comissão de afiliados'],
    ].filter(([, valor]) => valor > 0);
    const credito = r2(v.liberado + taxas.reduce((s, [, valor]) => s + valor, 0) + v.devolucao);
    const bruto = r2(credito + v.comissao + v.frete + v.impostos + v.pix);
    const lista = [{
        ...comum, tipo: 'venda', descricao: 'Repasse do pedido', pagamentoId: pedido,
        valorBruto: bruto, valorCredito: Math.max(credito, 0), valorDebito: credito < 0 ? -credito : 0, valorVendedor: v.liberado,
        tarifaMarketplace: -v.comissao, tarifaFrete: -v.frete, impostos: -v.impostos, cupomVendedor: -v.pix,
        dados: {
            order_income: oi, return_order_sn_list: (detalhe && detalhe.return_order_sn_list) || [],
            conferencia: { pago_comprador: v.pagoComprador, bruto_calculado: bruto, total_global: r2(bruto - v.pix), liberado: v.liberado },
        },
    }];
    for (const [tipo, valor, descricao] of taxas) {
        lista.push({ ...comum, tipo, descricao, pagamentoId: `${pedido}:${tipo}`, valorDebito: valor, valorBruto: 0 });
    }
    if (v.devolucao > 0) {
        lista.push({ ...comum, tipo: 'devolucao', descricao: 'Devolução ao comprador', pagamentoId: `${pedido}:devolucao`, valorDebito: v.devolucao, valorBruto: 0 });
    }
    return lista;
}

// Tipos da carteira (get_wallet_transaction_list.transaction_type)
const CARTEIRA_IGNORADOS = new Set([101, 102, 202]); // liberação do pedido (já vem no repasse) e saque concluído (situação)
const SAQUE = new Set([201, 203]);

/** Movimentos do extrato da carteira (só o que não vem pelo repasse). */
function movimentosDaCarteira(transacoes) {
    const lista = [];
    for (const x of transacoes || []) {
        const tipoShopee = Number(x.transaction_type);
        if (CARTEIRA_IGNORADOS.has(tipoShopee)) continue;
        const valor = r2(num(x.amount));
        if (!valor) continue;
        const saque = SAQUE.has(tipoShopee);
        const id = String(x.transaction_id ?? `${tipoShopee}-${x.create_time}`);
        lista.push({
            tipo: saque ? 'saque' : 'ajuste', grupo: '', tipoRegistro: `wallet_${tipoShopee}`,
            descricao: String(x.description || x.reason || (saque ? (tipoShopee === 203 ? 'Saque cancelado' : 'Saque para o banco') : `Movimento ${tipoShopee} da carteira`)).slice(0, 255),
            pagamentoId: `W${id}`, referenciaExterna: String(x.withdrawal_id || x.refund_sn || '').slice(0, 60),
            pedidoExterno: String(x.order_sn || '').slice(0, 60), dataLiberacao: dataLocal(x.create_time), moeda: 'BRL',
            valorCredito: valor > 0 ? valor : 0, valorDebito: valor < 0 ? -valor : 0, valorBruto: 0,
            saldo: x.current_balance !== undefined && x.current_balance !== null ? r2(x.current_balance) : null,
            dados: { transacao: x },
        });
    }
    return lista;
}

module.exports = { movimentosDoPedido, movimentosDaCarteira, valoresDoRepasse, dataLocal };
