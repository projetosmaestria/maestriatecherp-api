const { QueryTypes } = require('sequelize');
const agrupamento = require('../../financeiro/agrupamento');

/*
 * Loja Integrada — pagamento do pedido da loja → tipo de recebimento e parcelas do SAX (decisão 3 de
 * docs/integracao_lojaintegrada/decisoes.md, a mesma regra aprovada para o Magento 2). O desktop ignorava o pagamento
 * (bloco comentado) e gravava sempre uma parcela com o tipo padrão (defeito 12 do levantamento).
 *
 * calcular(pedido, regras, { hoje }) é PURA (sem banco). pedido = GET /v1/pedido/{numero}:
 *   pagamentos[]: { id, valor, valor_pago, pagamento_tipo, forma_pagamento: { codigo, nome }, parcelamento: { numero_parcelas, valor_parcela } }
 *   situacao: { codigo, aprovado, cancelado }; valor_total, valor_subtotal, valor_envio, valor_desconto.
 * regras = { depara: { [forma.codigo]: { tipo_recebimento_id, forma_pagamento_id } }, tipoPadrao, tipos, formas } (regrasDaEmpresa()).
 *
 * Regras (iguais às do Magento 2):
 *   - tipo de recebimento: o do de-para da forma; forma sem de-para → tipo padrão + pendência "Forma de pagamento sem de-para";
 *   - parcelas: parcelamento.numero_parcelas do pagamento; sem informação → 1. Valores iguais, resto na última;
 *   - vencimentos a partir da data do pedido: forma do SAX no de-para → 1ª em DIAS_ENTRADA dias e as demais a cada
 *     INTERVALO; tipo de cartão → 1ª em DIAS_PARA_COMPENSACAO (30 sem valor), a cada 30; demais pagos → à vista;
 *     não pagos → 1ª em DIAS_PARA_COMPENSACAO, a cada 30;
 *   - acréscimo (juros cobrados pela loja) = total − (produtos − desconto + frete); negativo vira desconto.
 */

const PENDENCIA_SEM_DEPARA = 'Forma de pagamento sem de-para';
const PENDENCIA_SEM_TIPO = 'Sem tipo de recebimento (configure o tipo padrão da integração)';
const MAX_PARCELAS = 48;

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const texto = (v) => String(v ?? '').trim();

const SITUACOES_PAGAS = ['pedido_pago', 'pedido_em_separacao', 'em_producao', 'pedido_enviado', 'pedido_entregue', 'pronto_para_retirada', 'pedido_efetuado_pago'];
const SITUACOES_CANCELADAS = ['pedido_cancelado', 'pedido_devolvido', 'pagamento_devolvido', 'pedido_chargeback', 'pagamento_cancelado', 'pedido_estornado'];

/** Código da situação do pedido na loja (situacao.codigo; aceita texto puro). */
function codigoSituacao(pedido) {
    const s = pedido && pedido.situacao;
    return texto(s && typeof s === 'object' ? s.codigo : s).toLowerCase();
}

/**
 * 'pago' | 'aguardando' | 'em_analise' | 'cancelado' | 'outra'. Usa os indicadores da loja (aprovado/cancelado) e,
 * sem eles, a lista de códigos.
 */
function situacaoDaLoja(pedido) {
    const s = (pedido && typeof pedido.situacao === 'object' && pedido.situacao) || {};
    const codigo = codigoSituacao(pedido);
    if (s.cancelado === true || SITUACOES_CANCELADAS.includes(codigo)) return 'cancelado';
    if (s.aprovado === true || SITUACOES_PAGAS.includes(codigo)) return 'pago';
    if (codigo === 'aguardando_pagamento') return 'aguardando';
    if (codigo === 'pagamento_em_analise') return 'em_analise';
    return 'outra';
}

/** Pagamento principal do pedido: o de maior valor (a Loja Integrada costuma mandar um). */
function pagamentoPrincipal(pedido) {
    const lista = Array.isArray(pedido && pedido.pagamentos) ? pedido.pagamentos.filter((p) => p && typeof p === 'object') : [];
    if (!lista.length) return null;
    return lista.reduce((a, b) => (n(b.valor) > n(a.valor) ? b : a), lista[0]);
}

function codigoForma(pg) {
    const f = pg && pg.forma_pagamento;
    return texto(f && typeof f === 'object' ? (f.codigo || f.code || f.id) : f);
}
function nomeForma(pg) {
    const f = pg && pg.forma_pagamento;
    return texto(f && typeof f === 'object' ? (f.nome || f.name || f.codigo) : f);
}

function numeroParcelas(pg) {
    const p = pg && pg.parcelamento;
    const q = parseInt(p && typeof p === 'object' ? (p.numero_parcelas ?? p.parcelas ?? p.quantidade) : (pg && pg.numero_parcelas), 10);
    return Math.min(MAX_PARCELAS, Math.max(1, q > 0 ? q : 1));
}

function dataDoPedido(pedido, hoje) {
    const t = texto(pedido && pedido.data_criacao);
    return /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : hoje;
}

function totais(pedido) {
    const total = r2(pedido && pedido.valor_total);
    const itens = r2(pedido && pedido.valor_subtotal);
    const frete = r2(pedido && pedido.valor_envio);
    let desconto = r2(Math.abs(n(pedido && pedido.valor_desconto)));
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
 */
function calcular(pedido, regras = {}, { hoje } = {}) {
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(String(hoje || '')) ? hoje : new Date().toISOString().slice(0, 10);
    const pg = pagamentoPrincipal(pedido);
    const forma = codigoForma(pg);
    const depara = (regras.depara || {})[forma] || null;
    const pendencias = [];
    let tipoId = depara && Number(depara.tipo_recebimento_id) ? Number(depara.tipo_recebimento_id) : null;
    const formaId = depara && Number(depara.forma_pagamento_id) ? Number(depara.forma_pagamento_id) : null;
    const semDepara = !tipoId;
    if (semDepara) {
        pendencias.push(forma ? `${PENDENCIA_SEM_DEPARA} (${forma})` : PENDENCIA_SEM_DEPARA);
        tipoId = Number(regras.tipoPadrao) || null;
        if (!tipoId) pendencias.push(PENDENCIA_SEM_TIPO);
    }
    const tipo = tipoId ? (regras.tipos || {})[tipoId] || null : null;
    const formaSax = formaId ? (regras.formas || {})[formaId] || null : null;
    const estaPago = situacaoDaLoja(pedido) === 'pago';
    const t = totais(pedido);
    const quantidade = numeroParcelas(pg);
    const p = prazos({ forma: formaSax, tipo, estaPago });
    const parcelas = agrupamento.gerarParcelas({ total: t.total, quantidade, modo: 'intervalo', primeira: p.primeira, intervalo: p.intervalo, hoje: dataDoPedido(pedido, dia) })
        .map((x) => ({ parcela: x.parcela, valor: x.valor, vencimento: x.vencimento }));
    return {
        forma, forma_nome: nomeForma(pg), tipo_recebimento_id: tipoId, forma_pagamento_id: formaId, sem_depara: semDepara, pago: estaPago, quantidade, parcelas,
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

module.exports = {
    calcular, regrasDaEmpresa, situacaoDaLoja, codigoSituacao, pagamentoPrincipal, codigoForma, nomeForma, numeroParcelas, totais, prazos,
    PENDENCIA_SEM_DEPARA, PENDENCIA_SEM_TIPO, MAX_PARCELAS, SITUACOES_PAGAS, SITUACOES_CANCELADAS,
};
