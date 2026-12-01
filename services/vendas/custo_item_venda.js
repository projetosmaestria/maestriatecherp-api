const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const bancoEmpresa = require('../../utils/banco_empresa');

/*
 * Custo do item do orçamento/pedido como o desktop grava (pro_orca.CUSTO_MEDIO e ULT_CUSTO por unidade vendida;
 * uAtualizacaoValoresOrcamento.pas): custo do cadastro do produto × parametros.INDICE no produto indexado × FATOR_QTDE
 * da unidade do item. Serviço: cad_serv.CUSTO_MEDIO e ULT_CUSTO. É a base da margem do relatório de orçamentos.
 */

const P = () => bancoEmpresa.prefixo();
const consultar = (sql, replacements = {}, transaction = null) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
const lista = (v) => [...new Set((v || []).map(Number).filter((x) => x > 0))];
const num = (v) => Number(v) || 0;
const arred7 = (v) => Math.round(num(v) * 1e7) / 1e7;

/** Custo por unidade vendida (pura): { custo_medio, ult_custo }. */
function custoDoItem(produto, { indice = 0, fatorQtde = 1 } = {}) {
	if (!produto) return { custo_medio: 0, ult_custo: 0 };
	const fatorIndice = produto.indexado && num(indice) > 0 ? num(indice) : 1;
	const fator = num(fatorQtde) > 0 ? num(fatorQtde) : 1;
	return { custo_medio: arred7(num(produto.custo_medio) * fatorIndice * fator), ult_custo: arred7(num(produto.ult_custo) * fatorIndice * fator) };
}

/** Custos do cadastro: { indice, produtos: Map(codigo → { custo_medio, ult_custo, indexado }), servicos: Map(codigo → {...}) }. */
async function carregar({ produtos = [], servicos = [] } = {}, transaction = null) {
	const codP = lista(produtos);
	const codS = lista(servicos);
	const [par] = await consultar(`SELECT INDICE i FROM ${P()}_principal.parametros LIMIT 1`, {}, transaction).catch(() => []);
	const mapaP = new Map();
	const mapaS = new Map();
	if (codP.length) {
		for (const p of await consultar(`SELECT CODIGO c, CUSTO_MEDIO cm, ULT_CUSTO uc, INDEXADO ix FROM ${P()}_publico.cad_prod WHERE CODIGO IN (:codP)`, { codP }, transaction)) {
			mapaP.set(Number(p.c), { custo_medio: num(p.cm), ult_custo: num(p.uc), indexado: String(p.ix || '').toUpperCase() === 'S' });
		}
	}
	if (codS.length) {
		for (const s of await consultar(`SELECT CODIGO c, CUSTO_MEDIO cm, ULT_CUSTO uc FROM ${P()}_publico.cad_serv WHERE CODIGO IN (:codS)`, { codS }, transaction)) {
			mapaS.set(Number(s.c), { custo_medio: num(s.cm), ult_custo: num(s.uc), indexado: false });
		}
	}
	return { indice: par ? num(par.i) : 0, produtos: mapaP, servicos: mapaS };
}

module.exports = { custoDoItem, carregar };
