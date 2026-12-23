/*
 * Conciliação marketplace — catálogo dos tipos de movimento do Mercado Livre / Mercado Pago.
 *
 * TIPOS: chave gravada em marketplace_movimento.TIPO e marketplace_parametro.TIPO (nunca mude uma chave existente).
 *   grupo: venda (casa com o pedido e baixa o título), tarifa (vira título a pagar já baixado), debito_venda
 *          (devolução/chargeback depois da baixa: débito vinculado ao pedido, com aviso), outros ("Outros
 *          movimentos", plano padrão por tipo), saque (transferência para o banco), saldo (só conferência)
 *   plano: true quando o tipo precisa de plano financeiro padrão (Parâmetros)
 *
 * DESCRIPTION do relatório de liberações → tipo (lista da documentação, seção 1.2 do levantamento). O que não está
 * na lista fica "outro" (aparece em "Outros movimentos" para o usuário classificar).
 */

const TIPOS = {
    venda: { rotulo: 'Venda (liberação do pagamento)', grupo: 'venda', plano: false },
    comissao: { rotulo: 'Tarifa de venda (Mercado Livre / Mercado Pago)', grupo: 'tarifa', plano: true, coluna: 'TARIFA_MARKETPLACE' },
    parcelamento: { rotulo: 'Custo do parcelamento sem juros', grupo: 'tarifa', plano: true, coluna: 'TARIFA_PARCELAMENTO' },
    frete: { rotulo: 'Frete cobrado do vendedor', grupo: 'tarifa', plano: true, coluna: 'TARIFA_FRETE' },
    impostos: { rotulo: 'Impostos retidos', grupo: 'tarifa', plano: true, coluna: 'IMPOSTOS' },
    cupom: { rotulo: 'Custo de oferecer desconto', grupo: 'tarifa', plano: true, coluna: 'CUPOM_VENDEDOR' },
    antecipacao: { rotulo: 'Tarifa de antecipação', grupo: 'tarifa', plano: true },
    devolucao: { rotulo: 'Devolução ao comprador', grupo: 'debito_venda', plano: true },
    chargeback: { rotulo: 'Contestação (chargeback)', grupo: 'debito_venda', plano: true },
    reclamacao: { rotulo: 'Reclamação / disputa', grupo: 'debito_venda', plano: true },
    frete_devolucao: { rotulo: 'Frete de devolução', grupo: 'debito_venda', plano: true },
    reserva: { rotulo: 'Reserva ou bloqueio de saldo', grupo: 'outros', plano: false },
    judicial: { rotulo: 'Bloqueio judicial / restrição', grupo: 'outros', plano: true },
    rendimento: { rotulo: 'Rendimento do saldo', grupo: 'outros', plano: true },
    credito: { rotulo: 'Parcela de crédito (Mercado Crédito)', grupo: 'outros', plano: true },
    full: { rotulo: 'Full: armazenagem e coleta', grupo: 'outros', plano: true },
    publicidade: { rotulo: 'Publicidade (Product Ads)', grupo: 'outros', plano: true },
    tarifa_faturada: { rotulo: 'Outras tarifas faturadas', grupo: 'outros', plano: true },
    bonificacao: { rotulo: 'Bonificação / nota de crédito', grupo: 'outros', plano: true },
    cobranca: { rotulo: 'Cobrança do Mercado Livre (MELIPAYMENTS)', grupo: 'outros', plano: true },
    credito_avulso: { rotulo: 'Crédito sem referência', grupo: 'outros', plano: true },
    saque: { rotulo: 'Saque para o banco', grupo: 'saque', plano: false },
    saldo: { rotulo: 'Saldo (linha de conferência)', grupo: 'saldo', plano: false },
    outro: { rotulo: 'Outro movimento', grupo: 'outros', plano: true },
    // Shopee (chamado 52493): taxas do pedido sem coluna própria em marketplace_movimento. Vêm como movimentos do mesmo
    // pedido (débito) e entram na venda como despesa (grupo tarifa_pedido, conciliacao.js); o Mercado Livre não as usa.
    taxa_servico: { rotulo: 'Taxa de serviço da Shopee', grupo: 'tarifa_pedido', plano: true },
    taxa_transacao: { rotulo: 'Taxa de transação da Shopee', grupo: 'tarifa_pedido', plano: true },
    afiliados: { rotulo: 'Comissão de afiliados (Shopee)', grupo: 'tarifa_pedido', plano: true },
    ajuste: { rotulo: 'Ajuste da Shopee na carteira', grupo: 'outros', plano: true },
};

// Rótulos que mudam com o marketplace da conta (o tipo gravado é o mesmo)
const ROTULOS_PLATAFORMA = {
    SHOPEE: {
        venda: 'Venda (repasse do pedido)',
        comissao: 'Comissão da Shopee',
        frete: 'Frete cobrado do vendedor (Shopee)',
        impostos: 'Impostos retidos pela Shopee',
        cupom: 'Desconto Pix (abatido nas taxas da Shopee)',
        devolucao: 'Devolução ao comprador (Shopee)',
    },
    'PAGAR.ME': {
        venda: 'Venda (recebimento)',
        comissao: 'Tarifa do Pagar.me',
        parcelamento: 'Taxa de antecipação do Pagar.me',
        devolucao: 'Estorno ao comprador',
    },
    MERCADO_PAGO: {
        comissao: 'Tarifa do Mercado Pago',
        cobranca: 'Cobrança do Mercado Pago',
    },
};

/** Rótulo do tipo para o marketplace da conta (MERCADO_LIVRE, SHOPEE, PAGAR.ME, MERCADO_PAGO). */
function rotulo(tipo, plataforma = '') {
    const p = ROTULOS_PLATAFORMA[String(plataforma || '').toUpperCase()];
    return (p && p[tipo]) || (TIPOS[tipo] || TIPOS.outro).rotulo;
}

/** Tipos de taxa do pedido que vêm como movimento próprio (Shopee). */
const TARIFAS_PEDIDO = Object.keys(TIPOS).filter((t) => TIPOS[t].grupo === 'tarifa_pedido');

const POR_DESCRICAO = [
    [/^(payment|pagamento)$/, 'venda'],
    // Relatório do painel em português (descrição sem acentos)
    [/^devolucao/, 'devolucao'],
    [/^mediacao/, 'reclamacao'],
    [/^(contestacao|estorno)/, 'chargeback'],
    [/^(saque|retirada|transferencia)/, 'saque'],
    [/^rendimento/, 'rendimento'],
    [/^refund/, 'devolucao'],
    [/^chargeback/, 'chargeback'],
    [/^dispute/, 'reclamacao'],
    [/^(shipping_return|shipping_refund|reserve_for_bpp_shipping_return)/, 'frete_devolucao'],
    [/^(shipping|shipping_cancel)$/, 'frete'],
    // Painel com o idioma em inglês (25/11/2026): rótulos em texto, não os códigos da API
    [/^shipping[ _]fee/, 'frete'],
    [/^mediation/, 'reclamacao'],
    [/^withdrawal/, 'saque'],
    [/^(tax_withdholding|tax_withholding)/, 'impostos'],
    [/^fee_release_in_advance/, 'antecipacao'],
    [/^payout/, 'saque'],
    [/^credit_payment/, 'credito'],
    [/^reserve_for_/, 'reserva'],
    [/^(judgment_bacen|fraud|restriction)/, 'judicial'],
    [/^asset_management_(gain|loss)/, 'rendimento'],
];

const SALDO = new Set(['initial_available_balance', 'total', 'available_balance']);

const semAcento = (t) => String(t).normalize('NFD').replace(/[\u0300-\u036f]/g, '');

/**
 * Tipo do SAX Web para uma linha do relatório de liberações. "Pagamento"/payment sem pedido nem referência é um crédito
 * sem referência (ex.: transferência recebida na conta); com referência MELIPAYMENTS-... é cobrança do Mercado Livre.
 */
function tipoDaLiberacao({ tipoRegistro = '', descricao = '', referenciaExterna = '', pedidoExterno = '', valorCredito = 0, valorDebito = 0 } = {}) {
    const rt = String(tipoRegistro).trim().toLowerCase();
    if (SALDO.has(rt)) return 'saldo';
    const d = semAcento(String(descricao).trim().toLowerCase());
    const ref = String(referenciaExterna || '').trim();
    if (/^MELIPAYMENTS/i.test(ref)) return 'cobranca';
    for (const [re, tipo] of POR_DESCRICAO) {
        if (!re.test(d)) continue;
        if (tipo === 'venda' && !String(pedidoExterno || '').trim() && !/^\d{6,30}$/.test(ref)) {
            if (!ref) return Number(valorCredito) > 0 && !(Number(valorDebito) > 0) ? 'credito_avulso' : 'outro';
            return 'outro';
        }
        return tipo;
    }
    return 'outro';
}

/** Tipo para uma cobrança do faturamento do Mercado Livre (grupo ML/MP/FULL...). */
function tipoDoFaturamento({ grupo = '', tipo = '', subtipo = '', bonificacao = false } = {}) {
    if (bonificacao) return 'bonificacao';
    const g = String(grupo).toUpperCase();
    const t = `${String(tipo).toUpperCase()} ${String(subtipo).toUpperCase()}`;
    if (g === 'FULL') return 'full';
    if (/PADS|ADS|PUBLICIDAD/.test(t)) return 'publicidade';
    if (/CFONPN|FINANC/.test(t)) return 'parcelamento';
    if (/CXD|ENVIO|SHIPPING/.test(t)) return 'frete';
    if (/^CV\b|CARGO POR VENTA|SALE_FEE/.test(t)) return 'comissao';
    return 'tarifa_faturada';
}

module.exports = { TIPOS, TARIFAS_PEDIDO, ROTULOS_PLATAFORMA, rotulo, tipoDaLiberacao, tipoDoFaturamento };
