/*
 * Cálculo de preços, margens e descontos — funções puras (sem banco), únicas para toda a API.
 *
 * Fonte no SAX desktop (newsax, ramo develop):
 *   - _Shared/FuncoesProdutos.pas: getComposicaoMargem, getValorPrecoVenda, getPercentualLucroBrutoVenda,
 *     getPercentualLucroBrutoSobreCusto/SobreVenda, getValorPontoDeEquilibrio, corrigeArredondamento,
 *     AtualizarDescMax, getValorVendaPeloIndiceFinanceiro;
 *   - _Shared/DADOS.pas: TCAD.RecalcCustoMedioProd (13851-14820), parte dos preços em 14531-14819;
 *   - VENDAS/RecalcPrecos.pas: CalcAuto e Gravar (desbloqueio de produtos).
 *
 * Correções em relação ao desktop (cada uma comentada junto da função):
 *   C1 arredondar/corrigirArredondamento: com mais de 3 casas o desktop comparava com a máscara '#,##0.00'
 *      contra '0,000' e nunca arredondava; aqui o preço "quase redondo" (diferença < 0,0005) vira 2 casas.
 *   C2 descontoMaximo: unidade sem cadastro em unid_prod deixava o fator nulo (preço 0 e percentual zerado);
 *      aqui vale fator 1. O percentual fica entre 0 e 100 (coluna decimal(5,2)).
 *   C3 pontoEquilibrio: o recálculo do desktop passava o LBV no lugar da margem adicional (e devolvia 0 sem
 *      margem); aqui é o preço que só cobre o custo e a margem adicional: custo ÷ (1 − margem adicional ÷ 100).
 *   C4 precoPelaMargem: o CalcAuto do desbloqueio deixava PREÇO sem valor inicial (lixo da linha anterior) quando
 *      a regra de ajuste não casava; aqui o preço volta sempre definido (0 quando a margem não permite).
 */

const EPS = 1e-9;

/**
 * Arredonda "para longe do zero" em `casas` decimais, sem o erro de ponto flutuante (1,005 → 1,01).
 * Equivale ao RoundDecimal/RoundDec do desktop.
 * @param {number} valor
 * @param {number} [casas=2]
 * @returns {number}
 */
function arredondar(valor, casas = 2) {
	const v = Number(valor) || 0;
	const f = 10 ** casas;
	const r = Math.round((Math.abs(v) * f) + EPS * f) / f;
	return v < 0 ? -r : r;
}

/**
 * Arredondamento final de um preço com as casas do valor unitário da empresa (empresas.DECIMAL_PROD_UNIT).
 * Fonte: corrigeArredondamento (FuncoesProdutos.pas:529).
 * Correção C1: com mais de 3 casas o desktop nunca arredondava (comparação de máscara impossível);
 * aqui, se o preço está a menos de 0,0005 de um valor com 2 casas, fica com 2 casas (ex.: 10,0000004 → 10,00).
 * Com até 3 casas, como o desktop: o preço fica com 2 casas.
 * @param {number} valor
 * @param {number} [casasEmpresa=2] DECIMAL_PROD_UNIT da empresa (0 a 7)
 * @returns {number}
 */
function corrigirArredondamento(valor, casasEmpresa = 2) {
	const casas = Math.max(0, Math.min(7, Number(casasEmpresa) || 0));
	const v = Number(valor) || 0;
	const duas = arredondar(v, 2);
	if (casas <= 3) return duas;
	const cheio = arredondar(v, casas);
	return Math.abs(duas - cheio) < 0.0005 - EPS ? duas : cheio;
}

/**
 * Soma da composição da margem (margem adicional) do produto numa tabela.
 * Fonte: getComposicaoMargem (FuncoesProdutos.pas:177): para cada margem ligada ao produto na tabela
 * (margem_prod), vale o percentual próprio do produto (margem_prod.PERCENTUAL) se for maior que zero,
 * senão o percentual da margem (comp_margem.PERC). Margens inativas no SAX Web continuam contando, como no desktop.
 * @param {Array<{perc:number, percentual?:number}>} margens
 * @returns {number}
 */
function composicao(margens = []) {
	return margens.reduce((soma, m) => {
		const proprio = Number(m.percentual) || 0;
		return soma + (proprio > 0 ? proprio : Number(m.perc) || 0);
	}, 0);
}

/**
 * Preço de venda pela margem: custo ÷ (100 − (LBV + composição)) × 100 × fator.
 * Fonte: RecalcCustoMedioProd (DADOS.pas:14624) e getValorPrecoVenda (FuncoesProdutos.pas:382).
 * Sem margem possível (100 − (LBV + composição) ≤ 0, comparado com 6 casas como o desktop) o preço é 0.
 * Correção C4: o preço sempre volta definido.
 * @param {number} custo custo médio (já na unidade/índice em que o preço é gravado)
 * @param {number} lbv lucro bruto sobre a venda (%)
 * @param {number} [comp=0] composição da margem (%)
 * @param {number} [fator=1] fator de multiplicação (unidade)
 * @returns {number}
 */
function precoPelaMargem(custo, lbv, comp = 0, fator = 1) {
	const divisor = 100 - ((Number(lbv) || 0) + (Number(comp) || 0));
	if (!(arredondar(divisor, 6) > 0)) return 0;
	return ((Number(custo) || 0) / divisor) * 100 * (Number(fator) || 1);
}

/**
 * LBV pelo preço: ((preço − custo) ÷ preço) × 100 − composição; preço zero dá −composição.
 * Fonte: getPercentualLucroBrutoVenda (FuncoesProdutos.pas:328) e RecalcCustoMedioProd (DADOS.pas:14591).
 * @param {number} preco
 * @param {number} custo
 * @param {number} [comp=0]
 * @returns {number}
 */
function lbvPeloPreco(preco, custo, comp = 0) {
	const p = Number(preco) || 0;
	if (p === 0) return 0 - (Number(comp) || 0);
	return (((p - (Number(custo) || 0)) / p) * 100) - (Number(comp) || 0);
}

/**
 * LBC (lucro bruto sobre o custo) pelo LBV: preço parcial = custo ÷ (100 − LBV) × 100; LBC = (parcial − custo) ÷ custo × 100.
 * Fonte: getPercentualLucroBrutoSobreCusto (FuncoesProdutos.pas:471). Custo zero dá 0.
 * @param {number} custo
 * @param {number} lbv
 * @returns {number}
 */
function lbcPeloLbv(custo, lbv) {
	const c = Number(custo) || 0;
	if (!(c > 0)) return 0;
	const divisor = 100 - (Number(lbv) || 0);
	const parcial = divisor > 0 ? (c / divisor) * 100 : 0;
	return ((parcial - c) / c) * 100;
}

/**
 * LBV pelo LBC: preço parcial = custo × (1 + LBC ÷ 100); LBV = (parcial − custo) ÷ parcial × 100.
 * Fonte: getPercentualLucroBrutoSobreVenda (FuncoesProdutos.pas:459).
 * @param {number} custo
 * @param {number} lbc
 * @returns {number}
 */
function lbvPeloLbc(custo, lbc) {
	const c = Number(custo) || 0;
	const parcial = c + (c * ((Number(lbc) || 0) / 100));
	return parcial > 0 ? ((parcial - c) / parcial) * 100 : 0;
}

/**
 * Ponto de equilíbrio: o preço que só cobre o custo e a margem adicional, custo ÷ (100 − margem adicional) × 100 × fator.
 * Fonte: getValorPontoDeEquilibrio (FuncoesProdutos.pas:393).
 * Correção C3: o recálculo do desktop passava o LBV no lugar da margem adicional e devolvia 0 sem margem;
 * aqui, sem margem adicional, o ponto de equilíbrio é o próprio custo; com 100% ou mais, o custo × fator (como o desktop).
 * @param {number} custo
 * @param {number} margemAdicional composição da margem (%)
 * @param {number} [fator=1]
 * @returns {number}
 */
function pontoEquilibrio(custo, margemAdicional, fator = 1) {
	const c = Number(custo) || 0;
	const m = Number(margemAdicional) || 0;
	const f = Number(fator) || 1;
	if (m >= 100) return c * f;
	if (m <= 0) return c * f;
	return (c / (100 - m)) * 100 * f;
}

/**
 * Desconto máximo de uma unidade numa tabela (descmax_prod).
 * Fonte: AtualizarDescMax (FuncoesProdutos.pas:565): preço da unidade = preço × FATOR_VAL (6 casas); com a tabela
 * ajustando o desconto pelo percentual (tab_precos.AJUSTE_DESC = 'P') o valor fica e o percentual é recalculado;
 * com 'V' (padrão) o percentual fica e o valor é recalculado.
 * Correção C2: unidade sem cadastro (fator nulo) usa fator 1 em vez de zerar o percentual; percentual entre 0 e 100.
 * @param {{preco:number, fatorVal?:number|null, perc:number, valor:number, ajuste?:'P'|'V'}} d
 * @returns {{perc:number, valor:number, precoUnidade:number}}
 */
function descontoMaximo({ preco, fatorVal, perc, valor, ajuste }) {
	const fator = Number(fatorVal) > 0 ? Number(fatorVal) : 1;
	const precoUnidade = arredondar((Number(preco) || 0) * fator, 6);
	if (ajuste === 'P') {
		const v = Number(valor) || 0;
		const p = precoUnidade !== 0 ? (v / precoUnidade) * 100 : 0;
		return { perc: arredondar(Math.max(0, Math.min(100, p)), 2), valor: arredondar(v, 5), precoUnidade };
	}
	const p = Math.max(0, Math.min(100, Number(perc) || 0));
	return { perc: arredondar(p, 2), valor: arredondar(precoUnidade * (p / 100), 5), precoUnidade };
}

/**
 * Valor no índice financeiro: produto indexado (cad_prod.INDEXADO = 'S') guarda custo e preço divididos pelo
 * índice (parametros.INDICE); para mostrar em reais multiplica.
 * Fonte: getValorVendaPeloIndiceFinanceiro (FuncoesProdutos.pas:521) e RecalcCustoMedioProd (DADOS.pas:13911/14444).
 * @param {number} valor
 * @param {number} indice
 * @param {boolean} indexado
 * @param {'aplicar'|'remover'} [sentido='aplicar'] 'remover' divide (de reais para o índice)
 * @returns {number}
 */
function aplicarIndice(valor, indice, indexado, sentido = 'aplicar') {
	const v = Number(valor) || 0;
	const i = Number(indice) || 0;
	if (!indexado || !(i > 0)) return v;
	return sentido === 'remover' ? v / i : v * i;
}

/**
 * Tabela dependente de uma tabela base (tab_precos.TABELA_BASE_ID): o reajuste é em valor (TIPO 'VALOR', soma)
 * ou percentual (multiplica por 1 + %).
 * Fonte: RecalcCustoMedioProd (DADOS.pas:14645-14718).
 *   - regra por preço (PRECO_VENDA): preço = preço da base + valor, ou × (1 + %); LBV e LBC da própria linha ficam;
 *   - regra por lucro (LUCRO_BRUTO): o preço da linha fica (0 → o da base) e o reajuste vai no LBV da base.
 * @param {{precoBase:number, lbvBase:number, precoAtual?:number, tipo?:'VALOR'|'PERCENTUAL', valor?:number, percentual?:number, regra:'PRECO'|'LUCRO'}} d
 * @returns {{preco:number, lbv:number|null}} lbv null = manter o da linha (regra por preço)
 */
function aplicarTabelaBase({ precoBase, lbvBase, precoAtual = 0, tipo = 'PERCENTUAL', valor = 0, percentual = 0, regra }) {
	const pb = Number(precoBase) || 0;
	const lb = Number(lbvBase) || 0;
	const porValor = String(tipo).toUpperCase() === 'VALOR';
	if (regra === 'LUCRO') {
		const preco = (Number(precoAtual) || 0) === 0 ? pb : Number(precoAtual);
		return { preco, lbv: porValor ? lb + (Number(valor) || 0) : lb + (lb * ((Number(percentual) || 0) / 100)) };
	}
	return { preco: porValor ? pb + (Number(valor) || 0) : pb + (pb * ((Number(percentual) || 0) / 100)), lbv: null };
}

/**
 * Regra de ajuste quando o custo muda: 'LUCRO' mantém o preço e recalcula o LBV; 'PRECO' mantém o LBV e recalcula o preço.
 * prod_tabprecos.AJUSTE_PELO_CUSTO_MEDIO = LUCRO_BRUTO | PRECO_VENDA | TABELA_PRECO (segue tab_precos.AJUSTE_CUSTO: L | P).
 * Fonte: uEnumTipoAjusteCustoMedio.pas e RecalcCustoMedioProd (DADOS.pas:14584/14611).
 * @param {string} ajusteProduto
 * @param {string} ajusteTabela
 * @returns {'LUCRO'|'PRECO'}
 */
function regraAjuste(ajusteProduto, ajusteTabela) {
	const a = String(ajusteProduto || 'TABELA_PRECO').toUpperCase();
	if (a === 'LUCRO_BRUTO') return 'LUCRO';
	if (a === 'PRECO_VENDA') return 'PRECO';
	return String(ajusteTabela || 'P').toUpperCase() === 'L' ? 'LUCRO' : 'PRECO';
}

/**
 * Valores derivados gravados em prod_tabprecos junto com o preço (DADOS.pas:14723-14728).
 * @returns {{percTotalCusto:number, percTotalVenda:number, valorMargemAdicional:number, valorLucro:number, valorMargemLucro:number}}
 */
function derivados({ preco, custo, lbv, lbc, percAdicionalVenda = 0, percAdicionalCusto = 0 }) {
	const valorMargemAdicional = (Number(custo) || 0) * ((Number(percAdicionalVenda) || 0) / 100);
	const valorLucro = (Number(preco) || 0) * ((Number(lbv) || 0) / 100);
	return {
		percTotalCusto: (Number(lbc) || 0) + (Number(percAdicionalCusto) || 0),
		percTotalVenda: (Number(lbv) || 0) + (Number(percAdicionalVenda) || 0),
		valorMargemAdicional, valorLucro, valorMargemLucro: valorLucro + valorMargemAdicional,
	};
}

module.exports = {
	arredondar, corrigirArredondamento, composicao, precoPelaMargem, lbvPeloPreco, lbcPeloLbv, lbvPeloLbc,
	pontoEquilibrio, descontoMaximo, aplicarIndice, aplicarTabelaBase, regraAjuste, derivados,
};
