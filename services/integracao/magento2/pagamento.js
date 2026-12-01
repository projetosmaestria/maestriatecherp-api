const { QueryTypes } = require('sequelize');
const agrupamento = require('../../financeiro/agrupamento');

/*
 * Magento 2 — pagamento do pedido da loja → tipo de recebimento e parcelas do SAX (item 7 de
 * docs/integracao_magento2/decisoes.md, aprovado em 19/11/2026). Usado pela importação de pedidos (etapa 2).
 *
 * calcular(pedido, regras, { hoje }) é PURA (sem banco): recebe o pedido como a API REST do Magento devolve
 * (GET /V1/orders) e as regras já lidas (regrasDaEmpresa()):
 *   regras = {
 *     depara: { [payment.method]: { tipo_recebimento_id, forma_pagamento_id } },
 *     tipoPadrao,                      tipo de recebimento padrão da integração (integracao_magento2.TIPO_RECEBIMENTO_PEDIDO_ID)
 *     tipos: { [codigo]: { cartao, dias_compensacao } },        tip_rece (CARTAO S/N, DIAS_PARA_COMPENSACAO)
 *     formas: { [codigo]: { dias_entrada, intervalo } },        cad_fpgt (DIAS_ENTRADA, INTERVALO)
 *   }
 *
 * Regras:
 *   - tipo de recebimento: o do de-para do método; método sem de-para (ou de-para sem tipo) → tipo padrão e a pendência
 *     "Método de pagamento sem de-para" (o pedido não é perdido; o usuário ajusta depois);
 *   - parcelas: o número informado pela loja (payment.installments, extension_attributes, additional_information — como
 *     objeto, JSON ou "installments: 3"); sem informação → 1. Valores iguais, o resto do arredondamento na última
 *     (GeraParcelas do desktop: agrupamento.dividir/gerarParcelas — mesma conta das parcelas do contas a receber);
 *   - vencimentos a partir da data do pedido: forma de pagamento no de-para → 1ª em DIAS_ENTRADA dias e as demais a cada
 *     INTERVALO; tipo de recebimento de cartão → 1ª em DIAS_PARA_COMPENSACAO dias (30 sem valor) e as demais a cada 30
 *     (prazo do cartão); demais (PIX, boleto, depósito) pagos → à vista (data do pedido); não pagos → 1ª em
 *     DIAS_PARA_COMPENSACAO dias, a cada 30;
 *   - acréscimo = juros da loja = total pago − (itens − desconto + frete + impostos/taxas da loja); diferença negativa
 *     vira desconto. Desconto do pedido = |discount_amount| da loja. As parcelas somam o total pago (grand_total).
 */

const PENDENCIA_SEM_DEPARA = 'Método de pagamento sem de-para';
const PENDENCIA_SEM_TIPO = 'Sem tipo de recebimento (configure o tipo padrão da integração)';
const MAX_PARCELAS = 48;

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const CHAVES_PARCELAS = ['installments', 'installment', 'installments_number', 'number_of_installments', 'cc_installments', 'parcelas', 'qtd_parcelas', 'quantidade_parcelas'];

function procurarParcelas(obj) {
    if (!obj || typeof obj !== 'object') return 0;
    for (const [k, v] of Object.entries(obj)) {
        if (CHAVES_PARCELAS.includes(String(k).toLowerCase())) {
            const q = parseInt(typeof v === 'object' && v !== null ? v.value : v, 10);
            if (q > 0) return q;
        }
    }
    return 0;
}

/** Número de parcelas informado pela loja (1 quando não há informação). */
function numeroParcelas(payment) {
    if (!payment || typeof payment !== 'object') return 1;
    let q = procurarParcelas(payment) || procurarParcelas(payment.extension_attributes);
    const adicional = payment.additional_information;
    if (!q && adicional && typeof adicional === 'object' && !Array.isArray(adicional)) q = procurarParcelas(adicional);
    if (!q && Array.isArray(adicional)) {
        for (const item of adicional) {
            if (item && typeof item === 'object') { q = procurarParcelas(item); if (q) break; continue; }
            const t = String(item ?? '').trim();
            if (/^[{[]/.test(t)) {
                try {
                    const j = JSON.parse(t);
                    q = Array.isArray(j) ? j.map(procurarParcelas).find((x) => x) || 0 : procurarParcelas(j);
                    if (q) break;
                } catch (e) { /* texto comum */ }
            }
            const m = t.match(/(?:installments?|parcelas?)\D{0,20}?(\d{1,2})\b/i) || t.match(/\b(\d{1,2})\s*x\b/i);
            if (m) { q = parseInt(m[1], 10); if (q) break; }
        }
    }
    return Math.min(MAX_PARCELAS, Math.max(1, q || 1));
}

/** Pedido pago na loja? (estado processing/complete, ou total pago = total do pedido) */
function pago(pedido) {
    const estado = String(pedido && pedido.state || '').toLowerCase();
    if (['processing', 'complete', 'closed'].includes(estado)) return true;
    const total = n(pedido && pedido.grand_total);
    const totalPago = n(pedido && (pedido.total_paid ?? (pedido.payment && pedido.payment.amount_paid)));
    return total > 0 && totalPago >= total - 0.005;
}

/** Data (AAAA-MM-DD) do pedido na loja; sem data, hoje. */
function dataDoPedido(pedido, hoje) {
    const t = String(pedido && pedido.created_at || '');
    return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : hoje;
}

/** Acréscimo (juros da loja), desconto, frete e impostos/taxas a partir dos totais do pedido. */
function totais(pedido) {
    const total = r2(pedido && pedido.grand_total);
    const itens = r2(pedido && pedido.subtotal);
    const frete = r2(pedido && pedido.shipping_amount);
    const outras = r2(pedido && pedido.tax_amount);
    let desconto = r2(Math.abs(n(pedido && pedido.discount_amount)));
    let acrescimo = r2(total - (itens - desconto + frete + outras));
    if (acrescimo < 0) { desconto = r2(desconto - acrescimo); acrescimo = 0; }
    return { total, itens, frete, outras_despesas: outras, desconto, acrescimo };
}

/** Primeira parcela (dias) e intervalo (dias) conforme a forma de pagamento ou o tipo de recebimento. */
function prazos({ forma, tipo, estaPago }) {
    if (forma) return { primeira: Math.max(0, n(forma.dias_entrada)), intervalo: n(forma.intervalo) > 0 ? n(forma.intervalo) : 30, regra: 'forma' };
    const dias = Math.max(0, n(tipo && tipo.dias_compensacao));
    if (tipo && (tipo.cartao === true || tipo.cartao === 'S')) return { primeira: dias || 30, intervalo: 30, regra: 'cartao' };
    if (estaPago) return { primeira: 0, intervalo: 30, regra: 'a_vista' };
    return { primeira: dias, intervalo: 30, regra: 'a_receber' };
}

/**
 * Calcula o pagamento do pedido. Devolve { metodo, tipo_recebimento_id, forma_pagamento_id, sem_depara, pago, quantidade,
 * parcelas: [{ parcela, valor, vencimento }], total, itens, frete, outras_despesas, desconto, acrescimo, regra_prazo, pendencias }.
 */
function calcular(pedido, regras = {}, { hoje } = {}) {
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(hoje || '')) ? hoje : new Date().toISOString().slice(0, 10);
    const payment = (pedido && pedido.payment) || {};
    const metodo = String(payment.method || '').trim();
    const depara = (regras.depara || {})[metodo] || null;
    const pendencias = [];
    let tipoId = depara && Number(depara.tipo_recebimento_id) ? Number(depara.tipo_recebimento_id) : null;
    const formaId = depara && Number(depara.forma_pagamento_id) ? Number(depara.forma_pagamento_id) : null;
    const semDepara = !tipoId;
    if (semDepara) {
        pendencias.push(PENDENCIA_SEM_DEPARA);
        tipoId = Number(regras.tipoPadrao) || null;
        if (!tipoId) pendencias.push(PENDENCIA_SEM_TIPO);
    }
    const tipo = tipoId ? (regras.tipos || {})[tipoId] || null : null;
    const forma = formaId ? (regras.formas || {})[formaId] || null : null;
    const estaPago = pago(pedido);
    const t = totais(pedido);
    const quantidade = numeroParcelas(payment);
    const p = prazos({ forma, tipo, estaPago });
    const parcelas = agrupamento.gerarParcelas({ total: t.total, quantidade, modo: 'intervalo', primeira: p.primeira, intervalo: p.intervalo, hoje: dataDoPedido(pedido, dia) })
        .map((x) => ({ parcela: x.parcela, valor: x.valor, vencimento: x.vencimento }));
    // Parcela "à vista" com primeira = 0 vence na própria data do pedido
    return {
        metodo, tipo_recebimento_id: tipoId, forma_pagamento_id: formaId, sem_depara: semDepara, pago: estaPago, quantidade, parcelas,
        ...t, regra_prazo: p.regra, pendencias,
    };
}

// ------------------------------------------------------------------------------------------- regras (banco)

/** Lê o de-para, o tipo padrão e as regras dos tipos/formas usados, para calcular(). */
async function regrasDaEmpresa(empresaId, { configuracao: conf = null, transaction } = {}) {
    const principal = require('../../../databases/sq_principal');
    const bancoEmpresa = require('../../../utils/banco_empresa');
    const configuracao = require('./configuracao');
    const c = conf || await configuracao.configuracao(empresaId);
    const linhas = await configuracao.deparaPagamentos(empresaId, transaction);
    const depara = Object.fromEntries(linhas.map((l) => [l.metodo, { tipo_recebimento_id: l.tipo_recebimento_id, forma_pagamento_id: l.forma_pagamento_id }]));
    const idsTipos = [...new Set([c && c.tipoRecebimentoPadrao, ...linhas.map((l) => l.tipo_recebimento_id)].map(Number).filter((x) => x > 0))];
    const idsFormas = [...new Set(linhas.map((l) => Number(l.forma_pagamento_id)).filter((x) => x > 0))];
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
    return { depara, tipoPadrao: c ? c.tipoRecebimentoPadrao : null, tipos, formas };
}

module.exports = { calcular, regrasDaEmpresa, numeroParcelas, pago, totais, prazos, PENDENCIA_SEM_DEPARA, PENDENCIA_SEM_TIPO, MAX_PARCELAS };
