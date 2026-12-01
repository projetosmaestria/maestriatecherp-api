const Decimal = require('decimal.js');

/*
 * Aritmética do serviço de impostos. Tudo que é valor, alíquota ou percentual passa por Decimal (decimal.js), nunca por
 * número binário. Fonte da conversão: RoundDec e tipos Currency/Double do SAX desktop
 * (sax/_Shared/Funcoes.pas:2278; docs/plano_calculo_impostos_anexo_d.md, D.8 item 9).
 */

Decimal.set({ precision: 40, rounding: Decimal.ROUND_HALF_UP });

/** Converte número, texto (do MySQL) ou Decimal em Decimal; vazio/nulo/inválido = 0. */
function D(valor) {
	if (valor instanceof Decimal) return valor;
	if (valor === null || valor === undefined || valor === '') return new Decimal(0);
	try { return new Decimal(valor); } catch (e) { return new Decimal(0); }
}

/**
 * RoundDec do Delphi: trunca uma casa a mais e arredonda meia-casa para longe do zero. Como o arredondamento da casa N depende
 * só do dígito N+1, o resultado é o de ROUND_HALF_UP (longe do zero) sobre o valor exato. Difere do Delphi só onde o ponto
 * flutuante binário (Extended) muda o dígito N+1 (casos isolados de 1 centavo; ver o corpus).
 */
function roundDec(valor, casas = 2) {
	return D(valor).toDecimalPlaces(casas, Decimal.ROUND_HALF_UP);
}

/**
 * Valor gravado em campo Currency (4 casas fixas, como Self.FBaseICMS etc. no Delphi). Conversão de Double para Currency no
 * Delphi arredonda para o par mais próximo; usado nos campos de base e valor do item.
 */
function currency(valor) {
	return D(valor).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
}

/** Percentual: valor × (taxa ÷ 100). */
const pct = (valor, taxa) => D(valor).times(D(taxa)).div(100);

/** Número para JSON/banco (2 casas a não ser que se peça outra); use só na saída. */
const paraNumero = (valor, casas = 4) => D(valor).toDecimalPlaces(casas, Decimal.ROUND_HALF_UP).toNumber();

module.exports = { Decimal, D, roundDec, currency, pct, paraNumero };
