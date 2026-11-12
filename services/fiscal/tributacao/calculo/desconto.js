/*
 * Desconto do item na base de cada imposto (`empresas.TIPO_DESC_TRIBUT`) — decisão 2: seguir o ERP, imposto a imposto
 * (levantamento 03_tributos_nfe.md, seção 2; UTributos.pas:856-1426).
 *
 * `I` (implícito): o desconto sai da base de todos os impostos.
 * `E` (explícito, padrão): o desconto sai da base do ICMS próprio só com SUBTRAI_DESCONTO_BASE_ICMS da regra de ICMS e
 * da base do IPI só com SUBTRAI_DESCONTO_BASE_IPI da regra de IPI; o II fica com o valor cheio; ICMS a subtrair, ST e
 * PIS/COFINS sempre sem o desconto.
 *
 * | Imposto              | I     | E                                          |
 * |----------------------|-------|--------------------------------------------|
 * | II                   | V − D | V                                          |
 * | IPI (alíquota)       | V − D | V, − D com SUBTRAI_DESCONTO_BASE_IPI       |
 * | ICMS próprio         | V − D | V − D com SUBTRAI_DESCONTO_BASE_ICMS, senão V |
 * | ICMS a subtrair, ST  | V − D | V − D                                      |
 * | PIS/COFINS           | V − D | V − D                                      |
 *
 * Diferença do desktop: o IPI que entra na base do ICMS e da ST é o IPI do próprio item (ver ipi.js), e não um segundo
 * cálculo que, no explícito, ignorava SUBTRAI_DESCONTO_BASE_IPI (defeito 15 do levantamento 03). O IPI por unidade não
 * usa desconto (defeito 16).
 */

const IMPLICITO = 'I';
const EXPLICITO = 'E';

/** Tipo de desconto normalizado: 'I' ou 'E' (padrão). */
function tipo(tipoDesconto) {
	return String(tipoDesconto || '').trim().toUpperCase().charAt(0) === IMPLICITO ? IMPLICITO : EXPLICITO;
}

/**
 * Valor do item (V) que entra na base do imposto, já com ou sem o desconto (D).
 * @param {'II'|'IPI'|'ICMS'|'ST'|'PIS_COFINS'} imposto
 * @param {object} p
 * @param {number} p.valor V = valor dos produtos do item (vProd)
 * @param {number} p.desconto D = desconto do item
 * @param {string} p.tipoDesconto `empresas.TIPO_DESC_TRIBUT` ('I' | 'E')
 * @param {boolean} [p.subtrairDescontoIpi] SUBTRAI_DESCONTO_BASE_IPI da regra de IPI
 * @param {boolean} [p.subtrairDescontoIcms] SUBTRAI_DESCONTO_BASE_ICMS da regra de ICMS
 */
function valorNaBase(imposto, { valor, desconto, tipoDesconto, subtrairDescontoIpi = false, subtrairDescontoIcms = false }) {
	const V = Number(valor) || 0;
	const D = Number(desconto) || 0;
	if (tipo(tipoDesconto) === IMPLICITO) return V - D;
	switch (imposto) {
		case 'II': return V;
		case 'IPI': return subtrairDescontoIpi ? V - D : V;
		case 'ICMS': return subtrairDescontoIcms ? V - D : V;
		case 'ST':
		case 'PIS_COFINS': return V - D;
		default: throw new Error(`Imposto desconhecido no desconto: ${imposto}`);
	}
}

module.exports = { valorNaBase, tipo, IMPLICITO, EXPLICITO };
