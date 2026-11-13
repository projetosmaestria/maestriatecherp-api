const { D } = require('./dinheiro');
const { ErroImposto } = require('./contexto');
const { int } = require('./regras/produto');

/*
 * Normalização da entrada do cálculo: cada item do JSON vira os valores que o motor usa (produto, unidade de medida, fatores, valor bruto).
 * Conversão de TPedidoProduto.CreateJSON (sax/VENDAS/entidades/uPedidoProduto.pas:549).
 * Contrato: docs/plano_calculo_impostos.md, Anexo A (campos de entrada).
 */

const opt = (obj, campo, padrao) => (obj[campo] === undefined || obj[campo] === null || obj[campo] === '' ? padrao : obj[campo]);
const obrigatorio = (obj, campo) => {
	if (obj[campo] === undefined || obj[campo] === null || obj[campo] === '') throw new ErroImposto(`Campo obrigatório ausente no item: ${campo}`);
	return obj[campo];
};

/** Unidade do produto: a informada (sigla); se não houver, a padrão de saída (PADR_SAI = 'S', menor código). */
async function carregarUnidade(db, produtoId, sigla) {
	const colunas = 'CODIGO, FATOR_VAL, FATOR_QTDE, SIGLA';
	if (sigla) {
		const [u] = await db.consultar(`SELECT ${colunas} FROM ${db.publico}.unid_prod WHERE PRODUTO = :produto AND SIGLA = :sigla LIMIT 1`, { produto: produtoId, sigla });
		if (u) return u;
	}
	const [u] = await db.consultar(`SELECT ${colunas} FROM ${db.publico}.unid_prod WHERE PRODUTO = :produto AND PADR_SAI = 'S' ORDER BY CODIGO LIMIT 1`, { produto: produtoId });
	return u || null;
}

/** Produto por código; senão por número do fabricante (NUM_FABRICANTE). */
async function localizarProduto(db, itemJson) {
	const id = int(itemJson.produto_id);
	if (id !== 0) {
		const [p] = await db.consultar(`SELECT CODIGO FROM ${db.publico}.cad_prod WHERE CODIGO = :id`, { id });
		if (!p) throw new ErroImposto(`PRODUTO ID: ${id} NÃO ENCONTRADO`);
		return int(p.CODIGO);
	}
	const codigo = String(opt(itemJson, 'numero_fabricante', ''));
	const [p] = await db.consultar(`SELECT CODIGO FROM ${db.publico}.cad_prod WHERE NUM_FABRICANTE = :cod LIMIT 1`, { cod: codigo });
	if (!p) throw new ErroImposto(`PRODUTO numero_fabricante: ${codigo} NÃO ENCONTRADO`);
	return int(p.CODIGO);
}

/**
 * @param {object} db
 * @param {object} itemJson  item de `produtos[]`
 * @param {number} sequenciaPadrao  posição + 1
 */
async function normalizarItem(db, itemJson, sequenciaPadrao) {
	const produtoId = await localizarProduto(db, itemJson);
	const quantidade = D(obrigatorio(itemJson, 'quantidade'));
	const valorUnitario = D(obrigatorio(itemJson, 'valor_unitario'));
	obrigatorio(itemJson, 'valor_total_liquido');

	let fatorQuantidade = D(opt(itemJson, 'fator_quantidade', 1));
	let fatorValor = D(1);
	const unidade = await carregarUnidade(db, produtoId, opt(itemJson, 'unidade', ''));
	if (unidade) { // sem unidade cadastrada, vale o fator informado (padrão 1), como no Delphi
		fatorQuantidade = D(unidade.FATOR_QTDE);
		fatorValor = D(unidade.FATOR_VAL);
	}

	return {
		produtoId,
		sequencia: int(opt(itemJson, 'sequencia', sequenciaPadrao)),
		quantidade, valorUnitario, bruto: quantidade.times(valorUnitario),
		fatorQuantidade, fatorValor,
		desconto: D(opt(itemJson, 'desconto', 0)),
		outrasDespesas: D(opt(itemJson, 'outras_despesas', 0)),
		seguro: D(opt(itemJson, 'seguro', 0)),
		frete: D(opt(itemJson, 'valor_frete', 0)),
		lei400IPI: itemJson.lei_400_ipi === true || itemJson.lei_400_ipi === 'true',
		incidenciaLei400IPI: D(opt(itemJson, 'incidencia_lei_400_ipi', 0)),
		unidadeSigla: unidade ? String(unidade.SIGLA) : '',
	};
}

module.exports = { normalizarItem, localizarProduto, carregarUnidade };
