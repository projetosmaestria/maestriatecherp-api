/*
 * Arredondamentos do cálculo de impostos (levantamento 02_produtos_tela.md, seção de arredondamento).
 *
 * O desktop mistura três arredondamentos (RoundDec, Currency com 4 casas ao par, Round(x*100)/100 do MySQL) e erra
 * em empates binários (1,005 vira 1,00). Aqui: conta em ponto flutuante e UM arredondamento por valor final, meio para
 * cima (afastando do zero), corrigindo o erro binário — 1,005 → 1,01; −1,005 → −1,01.
 */

/** Número seguro: texto com vírgula, nulo e NaN viram número (0 quando inválido). */
function num(valor) {
	if (valor === null || valor === undefined || valor === '') return 0;
	if (typeof valor === 'number') return Number.isFinite(valor) ? valor : 0;
	const texto = String(valor).trim();
	const normalizado = texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto;
	const n = Number(normalizado);
	return Number.isFinite(n) ? n : 0;
}

/** Arredonda meio para cima, afastando do zero, em `casas` casas (padrão 2). */
function arred(valor, casas = 2) {
	const v = num(valor);
	if (v === 0) return 0;
	const fator = 10 ** casas;
	const absoluto = Math.abs(v);
	// (1 + EPSILON) leva 100,49999999999999 (1,005 × 100 em binário) para o lado do empate correto
	const r = Math.round(absoluto * fator * (1 + Number.EPSILON)) / fator;
	const resultado = v < 0 ? -r : r;
	return resultado === 0 ? 0 : resultado;
}

/** Trunca em `casas` casas (rateio do desconto do cabeçalho, como o desktop). */
function truncar(valor, casas = 2) {
	const v = num(valor);
	const fator = 10 ** casas;
	const r = Math.trunc(v * fator * (1 + Math.sign(v) * Number.EPSILON)) / fator;
	return r === 0 ? 0 : r;
}

/** Percentual de uma base: base × alíquota ÷ 100, sem arredondar. */
function pct(base, aliquota) {
	return (num(base) * num(aliquota)) / 100;
}

/** Valor do imposto: base × alíquota ÷ 100 arredondado em 2 casas. */
function imposto(base, aliquota, casas = 2) {
	return arred(pct(base, aliquota), casas);
}

/** Nunca negativo (DIFAL, ST, bases). */
function naoNegativo(valor) {
	const v = num(valor);
	return v > 0 ? v : 0;
}

/** Soma arredondando o resultado. */
function somar(valores, casas = 2) {
	return arred((valores || []).reduce((s, v) => s + num(v), 0), casas);
}

module.exports = { num, arred, truncar, pct, imposto, naoNegativo, somar };
