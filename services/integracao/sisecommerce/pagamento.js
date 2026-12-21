const { QueryTypes } = require('sequelize');
const agrupamento = require('../../financeiro/agrupamento');

/*
 * SIS eCommerce — pagamento do pedido da loja → tipo de recebimento e parcelas do SAX (decisão 4 de
 * docs/integracao_sisecommerce/decisoes.md, a mesma regra do Magento 2 e da Loja Integrada). O desktop ignorava o
 * pagamento (o de-para por tip_rece.SISECOMMERCE_ID está comentado em uIntegracaoSISeCommerce.pas) e gravava sempre uma
 * parcela com o tipo de recebimento padrão.
 *
 * calcular(pedido, regras, { hoje, pago }) é PURA (sem banco). pedido = item de GET /pedidos:
 *   pagamento: { forma_de_pagamento_id, forma_de_pagamento_nome, parcelas? (quando a loja informa) }
 *   totais: { subtotal, descontos, envio, total }
 * regras = { depara: { [forma_de_pagamento_id]: { tipo_recebimento_id, forma_pagamento_id } }, tipoPadrao, formaPadrao, tipos, formas }.
 *
 * Regras (iguais às do Magento 2):
 *   - tipo de recebimento: o do de-para da forma; forma sem de-para → tipo padrão + pendência "Forma de pagamento sem de-para";
 *   - parcelas: as que a loja informar; sem informação → 1 (como o desktop). Valores iguais, resto na última;
 *   - vencimentos a partir da data do pedido: forma do SAX no de-para → 1ª em DIAS_ENTRADA dias e as demais a cada
 *     INTERVALO; tipo de cartão → 1ª em DIAS_PARA_COMPENSACAO (30 sem valor), a cada 30; pedidos (pagos) → à vista;
 *     orçamentos → 1ª em DIAS_PARA_COMPENSACAO, a cada 30;
 *   - acréscimo (juros cobrados pela loja) = total − (produtos − desconto + frete); negativo vira desconto.
 */

const PENDENCIA_SEM_DEPARA = 'Forma de pagamento sem de-para';
const PENDENCIA_SEM_TIPO = 'Sem tipo de recebimento (configure o tipo padrão da integração)';
const MAX_PARCELAS = 48;

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();

/** Código do status do pedido na loja (status_codigo). */
function codigoStatus(pedido) {
    return Number(pedido && (pedido.status_codigo ?? pedido.status)) || 0;
}

/** 'pago' (status dos pedidos) | 'aguardando' (status dos orçamentos) | 'outra'. */
function situacaoDaLoja(pedido, conf) {
    const s = codigoStatus(pedido);
    if (s && s === Number(conf && conf.statusPedido)) return 'pago';
    if (s && s === Number(conf && conf.statusOrcamento)) return 'aguardando';
    return 'outra';
}

function codigoForma(pedido) {
    const pg = (pedido && pedido.pagamento) || {};
    return texto(pg.forma_de_pagamento_id ?? pg.forma_pagamento_id ?? '');
}
function nomeForma(pedido) {
    const pg = (pedido && pedido.pagamento) || {};
    return texto(pg.forma_de_pagamento_nome ?? pg.forma_pagamento_nome ?? '');
}

function numeroParcelas(pedido) {
    const pg = (pedido && pedido.pagamento) || {};
    const bruto = pg.parcelas ?? pg.numero_parcelas ?? pg.quantidade_parcelas ?? pg.qtd_parcelas;
    const q = parseInt(Array.isArray(bruto) ? bruto.length : bruto, 10);
    return Math.min(MAX_PARCELAS, Math.max(1, q > 0 ? q : 1));
}

/** Data do pedido (AAAA-MM-DD) ou hoje. */
function dataDoPedido(pedido, hoje) {
    const t = texto(pedido && pedido.data);
    return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : hoje;
}

function totais(pedido) {
    const t = (pedido && pedido.totais) || {};
    const total = r2(t.total);
    const itens = r2(t.subtotal);
    const frete = r2(t.envio);
    let desconto = r2(Math.abs(n(t.descontos)));
    let acrescimo = r2(total - (itens - desconto + frete));
    if (acrescimo < 0) { desconto = r2(desconto - acrescimo); acrescimo = 0; }
    return { total, itens, frete, outras_despesas: 0, desconto, acrescimo };
}

function prazos({ forma, tipo, estaPago }) {
    if (forma) return { primeira: Math.max(0, n(forma.dias_entrada)), intervalo: n(forma.intervalo) > 0 ? n(forma.intervalo) : 30, regra: 'forma' };
    const dias = Math.max(0, n(tipo && tipo.dias_compensacao));
    if (tipo && (tipo.cartao === true || tipo.cartao === 'S')) return { primeira: dias || 30, intervalo: 30, regra: 'cartao' };
    if (estaPago) return { primeira: 0, intervalo: 30, regra: 'a_vista' };
    return { primeira: dias, intervalo: 30, regra: 'a_receber' };
}

/**
 * Devolve { forma, forma_nome, tipo_recebimento_id, forma_pagamento_id, sem_depara, pago, quantidade,
 * parcelas: [{ parcela, valor, vencimento }], total, itens, frete, outras_despesas, desconto, acrescimo, regra_prazo, pendencias }.
 * opcoes.pago: o pedido entra como pedido aprovado (status dos pedidos).
 */
function calcular(pedido, regras = {}, { hoje, pago = false } = {}) {
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(hoje || '')) ? hoje : new Date().toISOString().slice(0, 10);
    const forma = codigoForma(pedido);
    const depara = (regras.depara || {})[forma] || null;
    const pendencias = [];
    let tipoId = depara && Number(depara.tipo_recebimento_id) ? Number(depara.tipo_recebimento_id) : null;
    const formaId = depara && Number(depara.forma_pagamento_id) ? Number(depara.forma_pagamento_id) : null;
    const semDepara = !tipoId;
    if (semDepara) {
        pendencias.push(forma ? `${PENDENCIA_SEM_DEPARA} (${forma}${nomeForma(pedido) ? ` - ${nomeForma(pedido)}` : ''})` : PENDENCIA_SEM_DEPARA);
        tipoId = Number(regras.tipoPadrao) || null;
        if (!tipoId) pendencias.push(PENDENCIA_SEM_TIPO);
    }
    const tipo = tipoId ? (regras.tipos || {})[tipoId] || null : null;
    // Sem forma no de-para vale a forma de pagamento padrão da integração (o desktop vencia em DiasPrimeiraParcela dela)
    const formaUsada = formaId || Number(regras.formaPadrao) || null;
    const formaSax = formaUsada ? (regras.formas || {})[formaUsada] || null : null;
    const t = totais(pedido);
    const quantidade = numeroParcelas(pedido);
    const p = prazos({ forma: formaSax, tipo, estaPago: !!pago });
    const parcelas = agrupamento.gerarParcelas({ total: t.total, quantidade, modo: 'intervalo', primeira: p.primeira, intervalo: p.intervalo, hoje: dataDoPedido(pedido, dia) })
        .map((x) => ({ parcela: x.parcela, valor: x.valor, vencimento: x.vencimento }));
    return {
        forma, forma_nome: nomeForma(pedido), tipo_recebimento_id: tipoId, forma_pagamento_id: formaId, sem_depara: semDepara, pago: !!pago, quantidade, parcelas,
        ...t, regra_prazo: p.regra, pendencias,
    };
}

/** Lê o de-para, o tipo padrão e as regras dos tipos/formas usados, para calcular(). */
async function regrasDaEmpresa(empresaId, { configuracao: conf = null, transaction } = {}) {
    const principal = require('../../../databases/sq_principal');
    const bancoEmpresa = require('../../../utils/banco_empresa');
    const configuracao = require('./configuracao');
    const c = conf || await configuracao.configuracao(empresaId);
    const linhas = await configuracao.deparaPagamentos(empresaId, transaction);
    const depara = Object.fromEntries(linhas.map((l) => [l.forma, { tipo_recebimento_id: l.tipo_recebimento_id, forma_pagamento_id: l.forma_pagamento_id }]));
    const idsTipos = [...new Set([c && c.tipoRecebimentoPadrao, ...linhas.map((l) => l.tipo_recebimento_id)].map(Number).filter((x) => x > 0))];
    const idsFormas = [...new Set([c && c.formaPagamentoPadrao, ...linhas.map((l) => l.forma_pagamento_id)].map(Number).filter((x) => x > 0))];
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
    calcular, regrasDaEmpresa, situacaoDaLoja, codigoStatus, codigoForma, nomeForma, numeroParcelas, totais, prazos, dataDoPedido,
    PENDENCIA_SEM_DEPARA, PENDENCIA_SEM_TIPO, MAX_PARCELAS,
};
