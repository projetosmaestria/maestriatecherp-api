/*
 * Conciliação marketplace — recebíveis do Pagar.me e relatório do Mercado Pago → movimentos (funções puras).
 *
 * Pagar.me (valores em centavos):
 *   - cada recebível pago (payable) é um movimento; PAGAMENTO_ID = id do recebível, REFERENCIA_EXTERNA = id da cobrança e
 *     o pedido é o "code" da cobrança (o número do pedido na loja);
 *   - credit → venda: bruto = amount; fee + fraud_coverage_fee → TARIFA_MARKETPLACE; anticipation_fee → TARIFA_PARCELAMENTO
 *     (na tela, "Taxa de antecipação"); refund → devolucao; chargeback e chargeback_refund → chargeback;
 *   - venda parcelada: o GRUPO leva as parcelas pagas no mesmo dia, "<pedido>|<início>-<fim>/<total>" (conciliacao.agrupar
 *     separa), para cada recebimento baixar as parcelas dele. À vista, o GRUPO é só o pedido.
 *
 * Mercado Pago: o relatório é o mesmo do Mercado Livre (leitor_liberacoes.js), mas a venda é da loja da empresa: o pedido
 * é o EXTERNAL_REFERENCE, que não precisa ser numérico; o ORDER_ID é um número interno do Mercado Pago.
 */

const reais = (centavos) => Math.round(Number(centavos) || 0) / 100;
const MAX_PEDIDO = 30; // PEDIDO_EXTERNO; no GRUPO (40) sobram 10 para as parcelas
const PARCELAS = /^(.+)\|(\d+)-(\d+)\/(\d+)$/;

/** Dia do pagamento: a data sem hora (00:00:00Z) vale como está; com hora, converte para Brasília. */
function dataDoPagamento(v) {
    const t = String(v || '');
    const m = t.match(/^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.0+)?(?:Z|\+00:00)?)?$/);
    if (m) return `${m[1]} 00:00:00`;
    const d = new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(t) ? t : `${t}Z`);
    if (!t || Number.isNaN(d.getTime())) return null;
    return new Date(d.getTime() - 3 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

/** Número do pedido na loja: code da cobrança (ou do pedido). Vazio quando não cabe ou não serve de chave. */
function pedidoDaCobranca(c) {
    const codigo = String((c && (c.code || (c.order && c.order.code))) || '').trim();
    return codigo.length <= MAX_PEDIDO && !codigo.includes('|') ? codigo : '';
}

function parcelasDaCobranca(c, recebiveis = []) {
    const t = (c && c.last_transaction) || {};
    return Math.max(1, Number(t.installments) || 0, ...recebiveis.map((r) => Number(r.installment) || 0));
}

/** "<pedido>|2-3/6" → { numero, parcelas: { inicio, fim, total } }; sem parcelas, { numero: grupo, parcelas: null }. */
function lerGrupo(grupo) {
    const m = String(grupo || '').match(PARCELAS);
    if (!m) return { numero: String(grupo || ''), parcelas: null };
    return { numero: m[1], parcelas: { inicio: Number(m[2]), fim: Number(m[3]), total: Number(m[4]) } };
}

/** Faixas de parcelas seguidas: [1,2,4] → [[1,2],[4,4]]. */
function faixas(parcelas) {
    const saida = [];
    for (const p of [...new Set(parcelas)].sort((a, b) => a - b)) {
        const ultima = saida[saida.length - 1];
        if (ultima && p === ultima[1] + 1) ultima[1] = p;
        else saida.push([p, p]);
    }
    return saida;
}

/**
 * Movimentos dos recebíveis de uma cobrança. anteriores: grupos já gravados das vendas desta cobrança (o estorno de uma
 * parcela entra na mesma venda em que ela foi recebida).
 */
function movimentosDaCobranca(cobranca, recebiveis, { anteriores = [] } = {}) {
    const id = String((cobranca && cobranca.id) || (recebiveis[0] && recebiveis[0].charge_id) || '');
    const pedido = pedidoDaCobranca(cobranca);
    const base = pedido || id;
    const total = parcelasDaCobranca(cobranca, recebiveis);
    const creditos = recebiveis.filter((r) => r.type === 'credit' || !r.type);
    const doDia = new Map();
    for (const r of creditos) {
        const dia = String(dataDoPagamento(r.payment_date) || '').slice(0, 10);
        doDia.set(dia, [...(doDia.get(dia) || []), Number(r.installment) || 1]);
    }
    const conhecidos = anteriores.map((g) => ({ grupo: g, ...lerGrupo(g) })).filter((g) => g.parcelas);
    for (const lista of doDia.values()) for (const [i, f] of faixas(lista)) conhecidos.push({ grupo: `${base}|${i}-${f}/${total}`, parcelas: { inicio: i, fim: f, total } });
    const grupoDe = (r) => {
        if (!base) return '';
        if (total <= 1) return base;
        const p = Number(r.installment) || 1;
        const g = conhecidos.find((x) => x.parcelas.inicio <= p && p <= x.parcelas.fim);
        return g ? g.grupo : `${base}|${p}-${p}/${total}`;
    };
    const NOMES = { venda: 'Recebimento', devolucao: 'Estorno ao comprador', chargeback: 'Contestação (chargeback)', volta: 'Contestação revertida' };
    return recebiveis.map((r) => {
        const tipo = r.type === 'refund' ? 'devolucao' : /^chargeback/.test(String(r.type || '')) ? 'chargeback' : 'venda';
        const saida = tipo === 'devolucao' || r.type === 'chargeback';
        const sinal = saida ? -1 : 1;
        const valor = Math.abs(Number(r.amount) || 0);
        const taxa = Math.abs(Number(r.fee) || 0) + Math.abs(Number(r.fraud_coverage_fee) || 0);
        const antecipacao = Math.abs(Number(r.anticipation_fee) || 0);
        const liquido = sinal * (valor - taxa - antecipacao);
        const parcela = Number(r.installment) || 1;
        const nome = r.type === 'chargeback_refund' ? NOMES.volta : NOMES[tipo];
        return {
            tipo, tipoRegistro: `payable_${r.type || 'credit'}`.slice(0, 30), descricao: `${nome}${total > 1 ? ` - parcela ${parcela}/${total}` : ''}`.slice(0, 60),
            dataLiberacao: dataDoPagamento(r.payment_date), dataTransacao: dataDoPagamento(r.accrual_at || r.created_at),
            pagamentoId: String(r.id), referenciaExterna: id, pedidoExterno: pedido, grupo: grupoDe(r), parcelas: total, moeda: 'BRL',
            meioPagamento: String(r.payment_method || '').slice(0, 30),
            valorBruto: reais(sinal * valor), valorCredito: liquido > 0 ? reais(liquido) : 0, valorDebito: liquido < 0 ? reais(-liquido) : 0,
            tarifaMarketplace: reais(-sinal * taxa), tarifaParcelamento: reais(-sinal * antecipacao),
            dados: {
                recebivel: {
                    id: r.id, type: r.type, status: r.status, amount: r.amount, fee: r.fee, anticipation_fee: r.anticipation_fee, fraud_coverage_fee: r.fraud_coverage_fee,
                    installment: r.installment, charge_id: r.charge_id, recipient_id: r.recipient_id, payment_date: r.payment_date, payment_method: r.payment_method,
                },
                cobranca: { id, code: cobranca && cobranca.code, status: cobranca && cobranca.status, amount: cobranca && cobranca.amount },
            },
        };
    }).filter((m) => m.dataLiberacao && (m.valorCredito || m.valorDebito || m.valorBruto));
}

/** Ajusta os movimentos lidos do relatório para uma conta do Mercado Pago (vendas da loja da empresa). */
function ajustarMercadoPago(movimentos) {
    return movimentos.map((m) => {
        const ref = String(m.referenciaExterna || '').trim();
        if (m.tipo === 'cobranca' || m.tipo === 'saque' || (!ref && !m.pedidoExterno)) return { ...m, grupo: m.tipo === 'cobranca' || m.tipo === 'saque' ? '' : m.grupo };
        const pagamento = /^(payment|pagamento)$/i.test(String(m.descricao || '').trim());
        return { ...m, tipo: m.tipo === 'outro' && pagamento ? 'venda' : m.tipo, grupo: ref && ref.length <= 40 && !PARCELAS.test(ref) ? ref : (m.pedidoExterno || m.pagamentoId || '') };
    });
}

module.exports = { movimentosDaCobranca, ajustarMercadoPago, lerGrupo, faixas, dataDoPagamento, pedidoDaCobranca };
