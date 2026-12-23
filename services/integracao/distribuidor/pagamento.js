const { QueryTypes } = require('sequelize');

/*
 * API Distribuidor — pagamento do pedido (decisão 10). A forma do distribuidor vira a forma de pagamento do SAX:
 *   1. a ligada em integracao_distribuidor_pagamento;
 *   2. sem ligação, a forma do SAX com o mesmo código (é o que o desktop fazia);
 *   3. sem ela, a forma padrão da integração, com aviso.
 * As parcelas saem da forma (quantidade, entrada e intervalo) pela mesma regra da nota e fecham com o total do pedido no
 * SAX. O desktop não gerava parcelas.
 */

const db = () => require('../../../databases/sq_principal');
const B = (nome) => require('../../../utils/banco_empresa').banco(nome);
const consultar = (sql, replacements = {}, transaction = null) => db().query(sql, { type: QueryTypes.SELECT, replacements, transaction });

/** Qual forma e qual tipo usar (puro). regras: { ligacoes: Map(forma → { forma, tipo }), formas: Map(codigo → linha), tipoPadrao, formaPadrao }. */
function resolver(forma, regras) {
    const avisos = [];
    const l = regras.ligacoes.get(Number(forma)) || null;
    let codigo = 0;
    if (l && Number(l.forma)) codigo = Number(l.forma);
    else if (Number(forma) > 0 && regras.formas.has(Number(forma))) codigo = Number(forma);
    else {
        codigo = Number(regras.formaPadrao) || 0;
        const origem = Number(forma) > 0 ? `Forma de pagamento ${forma} do distribuidor sem ligação` : 'O distribuidor não informou a forma de pagamento';
        avisos.push(codigo ? `${origem}: entrou com a forma padrão` : `${origem}: escolha a forma no pedido`);
    }
    return { forma: codigo, tipo: Number(l && l.tipo) || Number(regras.tipoPadrao) || 0, avisos };
}

async function regrasDaEmpresa(conf) {
    const linhas = await require('./configuracao').formasPagamento(conf.empresaId);
    const formas = await consultar(`SELECT CODIGO, NUM_PARCELAS, INTERVALO, DIAS_ENTRADA FROM ${B('publico')}.cad_fpgt WHERE IFNULL(ATIVO, 'S') = 'S'`);
    const [emp] = await consultar(`SELECT COBRANCA_FRETE AS c FROM ${B('principal')}.empresas WHERE FILIAL = :f`, { f: conf.empresaId });
    return {
        ligacoes: new Map(linhas.map((l) => [Number(l.forma), { forma: l.forma_pagamento_id, tipo: l.tipo_recebimento_id }])),
        formas: new Map(formas.map((f) => [Number(f.CODIGO), f])), tipoPadrao: conf.tipoRecebimentoPadrao, formaPadrao: conf.formaPagamentoPadrao,
        cobrancaFrete: Number(emp && emp.c) || 0,
    };
}

/** Parcelas do total, pela forma (à vista sem forma). */
function parcelas({ total, forma, tipo, base, frete = 0 }, regras) {
    const { parcelasDaForma } = require('../../vendas/nota_saida/regras');
    const f = regras.formas.get(Number(forma)) || { NUM_PARCELAS: 1, INTERVALO: 0, DIAS_ENTRADA: 0 };
    return parcelasDaForma({ total, forma: f, base, cobrancaFrete: regras.cobrancaFrete, extras: { frete }, tipo })
        .map((p) => ({ parcela: p.parcela, valor: p.valor, vencimento: p.vencimento, tipo_receb: tipo }));
}

module.exports = { resolver, regrasDaEmpresa, parcelas };
