/*
 * Cálculos do desconto de duplicatas, sem banco (CadDescDuplicatas.pas):
 *   juros de cada título = valor × (% mensal ÷ 30 × dias) ÷ 100, com dias = vencimento − data do desconto (btnAplicarClick);
 *   % de juros do título = juros ÷ valor × 100; juros acima do valor ficam no valor do título (100%) (Grid1CellValidate);
 *   % mensal equivalente a um total de juros = (juros ÷ Σ(valor × dias)) × 100 × 30 (CalcJurosMensal);
 *   valor em dinheiro = duplicatas − (juros + IOF + contrato + documento) (TotalizarDin);
 *   prazo médio = média dos dias entre o vencimento e a data do desconto (relatório do desconto).
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;

/** Dias entre a data do desconto e o vencimento (inteiro, como o Trunc do desktop). */
function dias(vencimento, dataDesconto) {
	const v = Date.parse(`${String(vencimento).slice(0, 10)}T00:00:00Z`);
	const d = Date.parse(`${String(dataDesconto).slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(v) || Number.isNaN(d)) return 0;
	return Math.trunc((v - d) / 86400000);
}

/** Juros e % de um título pelo % de juros mensal. */
function jurosPeloMensal(titulo, percMensal, dataDesconto) {
	const perc = r4((Number(percMensal) || 0) / 30 * dias(titulo.vencimento, dataDesconto));
	return { percentual: perc, juros: limitarJuros(titulo.valor, r2((Number(titulo.valor) || 0) * perc / 100)) };
}

/** Juros digitados no título: nunca acima do valor dele. */
const limitarJuros = (valor, juros) => Math.min(r2(Math.max(Number(juros) || 0, 0)), r2(valor));
const percentualDe = (valor, juros) => (Number(valor) > 0 ? r4((Number(juros) / Number(valor)) * 100) : 0);

/** % mensal equivalente aos juros totais distribuídos pelo valor × dias dos títulos. */
function percMensalEquivalente(titulos, jurosTotal, dataDesconto) {
	const base = titulos.reduce((s, t) => s + (Number(t.valor) || 0) * dias(t.vencimento, dataDesconto), 0);
	return base > 0 ? r4((Number(jurosTotal) / base) * 100 * 30) : 0;
}

/** Totais do desconto a partir dos títulos e dos encargos. */
function totais(titulos, { iof = 0, contrato = 0, documento = 0 } = {}, dataDesconto = null) {
	const duplicatas = r2(titulos.reduce((s, t) => s + (Number(t.valor) || 0), 0));
	const juros = r2(titulos.reduce((s, t) => s + (Number(t.valor_juros ?? t.juros) || 0), 0));
	const encargos = r2(juros + r2(iof) + r2(contrato) + r2(documento));
	const prazo = dataDesconto && titulos.length ? r2(titulos.reduce((s, t) => s + dias(t.vencimento, dataDesconto), 0) / titulos.length) : 0;
	return { quantidade: titulos.length, duplicatas, juros, iof: r2(iof), contrato: r2(contrato), documento: r2(documento), encargos, dinheiro: r2(duplicatas - encargos), prazo_medio: prazo };
}

module.exports = { r2, r4, dias, jurosPeloMensal, limitarJuros, percentualDe, percMensalEquivalente, totais };
