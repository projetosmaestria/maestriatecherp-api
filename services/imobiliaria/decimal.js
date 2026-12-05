const DecimalBase = require('decimal.js');

/*
 * Aritmética decimal da imobiliária (pré-nota de serviço da ordem de repasse e alteração do IBS/CBS das pré-notas).
 * Mesma configuração usada antes pelo serviço de impostos antigo: 40 dígitos significativos e arredondamento meio para
 * cima (afastando do zero). É um clone do decimal.js, para não mudar a configuração global de quem usa a biblioteca.
 */

const Decimal = DecimalBase.clone({ precision: 40, rounding: DecimalBase.ROUND_HALF_UP });

/** Converte número, texto (do MySQL) ou Decimal em Decimal; vazio/nulo/inválido = 0. */
function D(valor) {
	if (valor instanceof DecimalBase && valor.constructor === Decimal) return valor;
	if (valor === null || valor === undefined || valor === '') return new Decimal(0);
	try {
		// Decimal de outra configuração (outro clone): refeito nesta, pelo texto
		return new Decimal(valor instanceof DecimalBase ? valor.toString() : valor);
	} catch (e) {
		return new Decimal(0);
	}
}

/** Valor de campo Currency do desktop: 4 casas, arredondamento ao par (conversão de Double para Currency no Delphi). */
function currency(valor) {
	return D(valor).toDecimalPlaces(4, Decimal.ROUND_HALF_EVEN);
}

module.exports = { Decimal, D, currency };
