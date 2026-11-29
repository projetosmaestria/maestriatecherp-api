/*
 * Cálculos (puros, sem banco) de duas consultas do "Mais ações" de Cadastros > Produtos, como a consulta de produtos
 * do SAX desktop (_Shared/Produtos.pas):
 *
 *   estoquePorUnidade(estoqueBase, unidades)   Distribuição por unidade (PrecoEstqUnid.pas): o estoque em cada unidade
 *       do produto = estoque na unidade base ÷ FATOR_QTDE da unidade (FATOR_QTDE = quantas unidades base cabem nela,
 *       services/estoque/unidades.js). O desktop dividia o prod_setor.ESTOQUE direto, sem o fator gravado na linha do
 *       setor; aqui o estoque base já vem com ele (sql.saldoBase).
 *
 *   possivelProducao(componentes)              Estoque de engenharia (uProdutoEstoqueEngenharia.pas): para cada
 *       componente da estrutura (1º nível), quantas unidades do produto o estoque dele permite fazer = parte inteira de
 *       estoque ÷ consumo por unidade; a quantidade possível do produto é a menor entre os componentes. Diferenças do
 *       desktop: o consumo inclui a perda (QUANTIDADE + PERDA, o que a produção baixa) e o estoque igual ao consumo
 *       já permite 1 (o desktop exigia estoque maior que a quantidade). Componente com consumo zero não limita.
 */

const num = (v) => Number(v) || 0;
const r7 = (v) => Math.round(num(v) * 1e7) / 1e7;

/**
 * @param {number} estoqueBase estoque do produto na unidade base
 * @param {Array<{fator_qtde:number}>} unidades
 * @returns {Array<object>} as mesmas unidades com `estoque` na unidade
 */
function estoquePorUnidade(estoqueBase, unidades) {
	return (unidades || []).map((u) => {
		const fator = num(u.fator_qtde) > 0 ? num(u.fator_qtde) : 1;
		return { ...u, fator_qtde: fator, estoque: r7(num(estoqueBase) / fator) };
	});
}

/**
 * @param {Array<{quantidade:number, perda?:number, estoque:number}>} componentes
 * @returns {{componentes:Array<object>, possivel:number|null, limitante:number|null}} possivel null = sem componente que limite;
 *          limitante = índice do componente que dá a menor quantidade
 */
function possivelProducao(componentes) {
	let possivel = null;
	let limitante = null;
	const linhas = (componentes || []).map((c, i) => {
		const consumo = r7(num(c.quantidade) + Math.max(num(c.perda), 0));
		const estoque = num(c.estoque);
		const pode = consumo > 0 ? Math.max(0, Math.floor(r7(estoque / consumo) + 1e-9)) : null;
		if (pode !== null && (possivel === null || pode < possivel)) { possivel = pode; limitante = i; }
		return { ...c, consumo, possivel: pode };
	});
	return { componentes: linhas, possivel, limitante };
}

module.exports = { estoquePorUnidade, possivelProducao };
