const { QueryTypes } = require('sequelize');
const agrupamento = require('../../financeiro/agrupamento');

/*
 * Wapstore — pagamento do pedido da loja → tipo de recebimento e parcelas do SAX (decisão 8, a mesma regra da Tray e do Magento 2).
 * O desktop gravava sempre 1 parcela e recusava o pedido sem a ligação.
 *
 * calcular(pedido, regras, { hoje, pago, freteZerado }) é PURA (sem banco).
 * regras = { depara: [{ forma, canal, tipo_recebimento_id }], tipoPadrao, formaPadrao, tipos, formas }.
 *
 * Regras:
 *   - tipo de recebimento: o ligado à forma de pagamento (gateway) na loja do canal (canalLoja); sem ele, o ligado só à
 *     forma. Sem ligação, o tipo padrão, com aviso. Sem nenhum dos dois o pedido não entra;
 *   - parcelas: a quantidade da loja (quantidadeParcelas), valores iguais e o resto na última (a soma fecha com o total);
 *   - vencimentos a partir da data do pedido: forma de pagamento padrão da integração → 1ª em DIAS_ENTRADA dias e as demais a
 *     cada INTERVALO; tipo de cartão → 1ª em DIAS_PARA_COMPENSACAO (30 sem valor), a cada 30; pedido pago → à vista;
 *     orçamento → 1ª em DIAS_PARA_COMPENSACAO, a cada 30;
 *   - totais: valem os itens, o frete, os juros e o totalPedido da loja. A diferença entra como desconto ou acréscimo, porque
 *     a soma dos cinco descontos da loja nem sempre fecha. Vale ou crédito que cobre os produtos: desconto = produtos e o
 *     frete = o que sobrou para pagar (como o desktop). Frete zerado: o frete sai do pedido e do total.
 */

const conversao = require('./conversao');

const PENDENCIA_SEM_DEPARA = 'Forma de pagamento sem tipo de recebimento ligado';
const PENDENCIA_SEM_TIPO = 'Sem tipo de recebimento (configure o tipo padrão da integração)';
const MAX_PARCELAS = 48;

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;

function numeroParcelas(pedido) {
    const q = Math.max(1, ...conversao.pagamentos(pedido).map((p) => parseInt(conversao.n(p.quantidadeParcelas), 10) || 1));
    return Math.min(MAX_PARCELAS, q);
}

/** Data do pedido (AAAA-MM-DD) ou hoje. */
function dataDoPedido(pedido, hoje) {
    return (conversao.dataPedido(pedido) || hoje).slice(0, 10);
}

/** Total de um item: o kit vale a soma dos itens dele (cada um tem o próprio valor). */
const totalItem = (i) => (i.kit && i.filhos.length ? r2(i.filhos.reduce((s, f) => s + r2(f.quantidade * f.unitario), 0)) : r2(i.quantidade * i.unitario));

function totais(pedido, { freteZerado = false } = {}) {
    const v = (pedido && pedido.valores) || {};
    const x = (k) => conversao.n(v[k]);
    const itens = r2(conversao.itens(pedido).reduce((s, i) => s + totalItem(i), 0));
    const pago = x('total');
    let frete = r2(Math.max(0, x('frete')));
    if (itens > 0 && r2(x('descontoAdicional') + x('descontoCupom')) >= r2(x('subtotal') || itens)) {
        frete = freteZerado ? 0 : r2(Math.max(0, pago));
        return { total: frete, itens, frete, outras_despesas: 0, desconto: itens, acrescimo: 0 };
    }
    const informado = r2(['descontoAdicional', 'descontoPromocao', 'descontoRevendedor', 'descontoBoleto', 'descontoCupom'].reduce((s, k) => s + x(k), 0));
    const outras = r2(Math.max(0, x('juros')) + Math.max(0, -informado));
    let desconto = Math.max(0, informado);
    const calculado = r2(itens - desconto + frete + outras);
    let total = r2(x('totalPedido')) || r2(pago) || calculado;
    let acrescimo = r2(total - calculado);
    if (acrescimo < 0) { desconto = r2(desconto - acrescimo); acrescimo = 0; }
    if (freteZerado) { total = r2(total - frete); frete = 0; }
    return { total, itens, frete, outras_despesas: outras, desconto, acrescimo };
}

function prazos({ forma, tipo, estaPago }) {
    if (forma) return { primeira: Math.max(0, n(forma.dias_entrada)), intervalo: n(forma.intervalo) > 0 ? n(forma.intervalo) : 30, regra: 'forma' };
    const dias = Math.max(0, n(tipo && tipo.dias_compensacao));
    if (tipo && (tipo.cartao === true || tipo.cartao === 'S')) return { primeira: dias || 30, intervalo: 30, regra: 'cartao' };
    if (estaPago) return { primeira: 0, intervalo: 30, regra: 'a_vista' };
    return { primeira: dias, intervalo: 30, regra: 'a_receber' };
}

/**
 * Devolve { forma, tipo_recebimento_id, forma_pagamento_id, sem_depara, pago, quantidade,
 * parcelas: [{ parcela, valor, vencimento }], total, itens, frete, outras_despesas, desconto, acrescimo, regra_prazo, pendencias }.
 * opcoes.pago: o pedido entra como pedido aprovado (aprovado na loja).
 */
function calcular(pedido, regras = {}, { hoje, pago = false, freteZerado = false } = {}) {
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(hoje || '')) ? hoje : new Date().toISOString().slice(0, 10);
    const forma = conversao.formaPagamento(pedido);
    const igual = (a, b) => String(a || '').trim().toUpperCase() === String(b || '').trim().toUpperCase();
    const ligadas = forma ? (regras.depara || []).filter((d) => Number(d.tipo_recebimento_id) > 0 && igual(d.forma, forma)) : [];
    const { loja } = conversao.canal(pedido);
    const depara = (loja && ligadas.find((d) => d.canal && igual(d.canal, loja))) || ligadas.find((d) => !d.canal) || null;
    const pendencias = [];
    let tipoId = depara && Number(depara.tipo_recebimento_id) ? Number(depara.tipo_recebimento_id) : null;
    const semDepara = !tipoId;
    if (semDepara) {
        tipoId = Number(regras.tipoPadrao) || null;
        if (!tipoId) pendencias.push(PENDENCIA_SEM_TIPO);
        else if (forma) pendencias.push(`${PENDENCIA_SEM_DEPARA} (${forma}${loja && ligadas.length ? `, ${loja}` : ''}): entrou com o tipo padrão`);
    }
    const tipo = tipoId ? (regras.tipos || {})[tipoId] || null : null;
    if (conversao.pagamentos(pedido).length > 1) pendencias.push('Pedido com mais de uma forma de pagamento na loja: entrou com a primeira; confira as parcelas');
    const formaUsada = Number(regras.formaPadrao) || null;
    const formaSax = formaUsada ? (regras.formas || {})[formaUsada] || null : null;
    const t = totais(pedido, { freteZerado });
    const quantidade = numeroParcelas(pedido);
    const p = prazos({ forma: formaSax, tipo, estaPago: !!pago });
    // Vale que cobre tudo: nada a receber
    const parcelas = !(t.total > 0) ? [] : agrupamento.gerarParcelas({ total: t.total, quantidade, modo: 'intervalo', primeira: p.primeira, intervalo: p.intervalo, hoje: dataDoPedido(pedido, dia) })
        .map((x) => ({ parcela: x.parcela, valor: x.valor, vencimento: x.vencimento }));
    return {
        forma, tipo_recebimento_id: tipoId, forma_pagamento_id: formaUsada, sem_depara: semDepara, pago: !!pago, quantidade, parcelas,
        ...t, regra_prazo: p.regra, pendencias,
    };
}

/** Lê o de-para, o tipo padrão e as regras dos tipos/formas usados, para calcular(). */
async function regrasDaEmpresa(empresaId, { configuracao: conf = null, transaction } = {}) {
    const principal = require('../../../databases/sq_principal');
    const bancoEmpresa = require('../../../utils/banco_empresa');
    const configuracao = require('./configuracao');
    const c = conf || await configuracao.configuracao(empresaId);
    const depara = await configuracao.deparaPagamentos(c && c.id, transaction);
    const idsTipos = [...new Set([c && c.tipoRecebimentoPadrao, ...depara.map((l) => l.tipo_recebimento_id)].map(Number).filter((x) => x > 0))];
    const idsFormas = [Number(c && c.formaPagamentoPadrao)].filter((x) => x > 0);
    const tipos = {};
    const formas = {};
    if (idsTipos.length) {
        const r = await principal.query(`SELECT CODIGO AS codigo, IFNULL(CARTAO, 'N') AS cartao, IFNULL(DIAS_PARA_COMPENSACAO, 0) AS dias_compensacao
            FROM ${bancoEmpresa.banco('financeiro')}.tip_rece WHERE CODIGO IN (:ids)`, { type: QueryTypes.SELECT, replacements: { ids: idsTipos }, transaction });
        r.forEach((x) => { tipos[x.codigo] = { cartao: x.cartao === 'S', dias_compensacao: Number(x.dias_compensacao) || 0 }; });
    }
    if (idsFormas.length) {
        const r = await principal.query(`SELECT CODIGO AS codigo, IFNULL(DIAS_ENTRADA, 0) AS dias_entrada, IFNULL(INTERVALO, 30) AS intervalo
            FROM ${bancoEmpresa.banco('publico')}.cad_fpgt WHERE CODIGO IN (:ids)`, { type: QueryTypes.SELECT, replacements: { ids: idsFormas }, transaction });
        r.forEach((x) => { formas[x.codigo] = { dias_entrada: Number(x.dias_entrada) || 0, intervalo: Number(x.intervalo) || 30 }; });
    }
    return { depara, tipoPadrao: c ? c.tipoRecebimentoPadrao : null, formaPadrao: c ? c.formaPagamentoPadrao : null, tipos, formas };
}

module.exports = {
    calcular, regrasDaEmpresa, numeroParcelas, totais, totalItem, prazos, dataDoPedido,
    PENDENCIA_SEM_DEPARA, PENDENCIA_SEM_TIPO, MAX_PARCELAS,
};
