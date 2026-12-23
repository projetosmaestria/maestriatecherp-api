const { QueryTypes } = require('sequelize');
const agrupamento = require('../../financeiro/agrupamento');
const documentos = require('../../../utils/documentos');

/*
 * Commerceplus — pagamento do pedido da loja → tipo de recebimento e parcelas do SAX (decisões 6 e 7 de
 * docs/integracao_commerceplus/decisoes.md, a mesma regra do Magento 2 e da Loja Integrada). O desktop gravava as
 * parcelas sem tipo de recebimento e com o valor da parcela sem valor inicial.
 *
 * calcular(pedido, regras, { hoje, pago }) é PURA (sem banco). pedido = item de GET /v1/pedidos:
 *   cnpjinstituicaopagamento, parcelas, precofrete, precodesconto, precotaxas, precototal, itens[].precounit/qtd
 * regras = { depara: { [cnpj]: { tipo_recebimento_id, forma_pagamento_id } }, tipoPadrao, tipoCartao, formaPadrao, tipos, formas }.
 *
 * Regras:
 *   - tipo de recebimento: o da instituição de pagamento (de-para pelo CNPJ). Sem ligação: o "tipo para pagamento por
 *     instituição" (TIPO_RECEBIMEN_CARTAO_PEDIDO_ID, o que o desktop previa) quando o pedido traz a instituição, senão o
 *     tipo padrão — sempre com aviso. Sem nenhum dos dois o pedido não entra;
 *   - parcelas: a quantidade da loja, valores iguais e o resto na última (a soma sempre fecha com o total);
 *   - vencimentos a partir da data do pedido: forma do SAX (a do de-para ou a padrão) → 1ª em DIAS_ENTRADA dias e as
 *     demais a cada INTERVALO; tipo de cartão → 1ª em DIAS_PARA_COMPENSACAO (30 sem valor), a cada 30; pedido pago → à
 *     vista; orçamento → 1ª em DIAS_PARA_COMPENSACAO, a cada 30;
 *   - totais: "precoprodutos" da loja vem com frete e desconto dentro, por isso vale a soma dos itens. Acréscimo = total −
 *     (itens − desconto + frete + taxas); negativo vira desconto.
 */

const conversao = require('./conversao');

const PENDENCIA_SEM_DEPARA = 'Instituição de pagamento sem tipo de recebimento ligado';
const PENDENCIA_SEM_TIPO = 'Sem tipo de recebimento (configure o tipo padrão da integração)';
const MAX_PARCELAS = 48;

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;

function numeroParcelas(pedido) {
    const q = parseInt(conversao.n(pedido && pedido.parcelas), 10);
    return Math.min(MAX_PARCELAS, Math.max(1, q > 0 ? q : 1));
}

/** Data do pedido (AAAA-MM-DD) ou hoje. */
function dataDoPedido(pedido, hoje) {
    return (conversao.dataLoja(pedido && pedido.dt) || hoje).slice(0, 10);
}

function totais(pedido) {
    const p = pedido || {};
    const itens = r2(conversao.itens(p).reduce((s, i) => s + r2(i.quantidade * i.unitario), 0));
    const frete = r2(Math.max(0, conversao.n(p.precofrete)));
    const outras = r2(Math.max(0, conversao.n(p.precotaxas)));
    let desconto = r2(Math.abs(conversao.n(p.precodesconto)));
    const calculado = r2(itens - desconto + frete + outras);
    const total = r2(conversao.n(p.precototal)) || calculado;
    let acrescimo = r2(total - calculado);
    if (acrescimo < 0) { desconto = r2(desconto - acrescimo); acrescimo = 0; }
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
function calcular(pedido, regras = {}, { hoje, pago = false } = {}) {
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(hoje || '')) ? hoje : new Date().toISOString().slice(0, 10);
    const forma = conversao.instituicao(pedido);
    const depara = (regras.depara || {})[forma] || null;
    const pendencias = [];
    let tipoId = depara && Number(depara.tipo_recebimento_id) ? Number(depara.tipo_recebimento_id) : null;
    const formaId = depara && Number(depara.forma_pagamento_id) ? Number(depara.forma_pagamento_id) : null;
    const semDepara = !tipoId;
    if (semDepara) {
        tipoId = (forma && Number(regras.tipoCartao)) || Number(regras.tipoPadrao) || Number(regras.tipoCartao) || null;
        if (!tipoId) pendencias.push(PENDENCIA_SEM_TIPO);
        else if (forma) pendencias.push(`${PENDENCIA_SEM_DEPARA} (${documentos.formatar(forma)}): entrou com o tipo padrão`);
    }
    const tipo = tipoId ? (regras.tipos || {})[tipoId] || null : null;
    // Sem forma no de-para vale a forma de pagamento padrão da integração (como o desktop)
    const formaUsada = formaId || Number(regras.formaPadrao) || null;
    const formaSax = formaUsada ? (regras.formas || {})[formaUsada] || null : null;
    const t = totais(pedido);
    const quantidade = numeroParcelas(pedido);
    const p = prazos({ forma: formaSax, tipo, estaPago: !!pago });
    const parcelas = agrupamento.gerarParcelas({ total: t.total, quantidade, modo: 'intervalo', primeira: p.primeira, intervalo: p.intervalo, hoje: dataDoPedido(pedido, dia) })
        .map((x) => ({ parcela: x.parcela, valor: x.valor, vencimento: x.vencimento }));
    return {
        forma, tipo_recebimento_id: tipoId, forma_pagamento_id: formaId, sem_depara: semDepara, pago: !!pago, quantidade, parcelas,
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
    const depara = Object.fromEntries(linhas.map((l) => [String(l.forma).toUpperCase(), { tipo_recebimento_id: l.tipo_recebimento_id, forma_pagamento_id: l.forma_pagamento_id }]));
    const idsTipos = [...new Set([c && c.tipoRecebimentoPadrao, c && c.tipoRecebimentoCartao, ...linhas.map((l) => l.tipo_recebimento_id)].map(Number).filter((x) => x > 0))];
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
    return { depara, tipoPadrao: c ? c.tipoRecebimentoPadrao : null, tipoCartao: c ? c.tipoRecebimentoCartao : null, formaPadrao: c ? c.formaPagamentoPadrao : null, tipos, formas };
}

module.exports = {
    calcular, regrasDaEmpresa, numeroParcelas, totais, prazos, dataDoPedido,
    PENDENCIA_SEM_DEPARA, PENDENCIA_SEM_TIPO, MAX_PARCELAS,
};
