const { D, roundDec } = require('./dinheiro');

/*
 * Comparação entre o resultado do serviço do SAX desktop e o da CalculadoraImpostos (modo IMPOSTOS_MOTOR=comparar).
 * Tolerância: ZERO centavo (decisão D4 de 09/11/2026): os valores são comparados em 2 casas, meia-casa para longe do zero.
 * Mudanças de comportamento fiscal não passam por aqui: este módulo só informa a diferença.
 */

const TOTAIS = ['base_pis', 'valor_pis', 'base_cofins', 'valor_cofins', 'base_difal', 'valor_difal', 'base_icms', 'valor_icms', 'base_icmsst', 'valor_icmsst',
	'base_ipi', 'valor_ipi', 'base_fcp', 'valor_fcp', 'valor_recolhimento'];
const ITEM_NUMERICOS = [
	'regra_pis_cofins', 'aliquota_pis', 'incidencia_pis', 'base_pis', 'valor_pis', 'aliquota_cofins', 'incidencia_cofins', 'base_cofins', 'valor_cofins',
	'aliquota_difal', 'base_difal', 'valor_difal', 'regra_icms', 'aliquota_icms', 'incidencia_icms', 'base_icms', 'valor_icms', 'diferimento_icms',
	'aliquota_icms_subtracao', 'incidencia_icms_subtracao', 'aliquota_icmsst', 'incidencia_icmsst', 'margem_icmsst', 'pauta_icmsst', 'base_icmsst', 'valor_icmsst',
	'regra_ipi', 'aliquota_ipi', 'base_ipi', 'valor_ipi', 'regra_fcp', 'aliquota_fcp', 'base_fcp', 'valor_fcp', 'valor_recolhimento', 'valor_total_liquido',
];
const ITEM_TEXTOS = ['cfop', 'cst_pis', 'cst_cofins', 'cst_icms', 'cst_ipi'];

const duas = (v) => roundDec(D(v === undefined || v === null || v === '' ? 0 : v), 2);
const texto = (v) => (v === undefined || v === null ? '' : String(v));

/** @returns {{iguais: boolean, diferencas: Array<{item: (number|null), campo: string, desktop: any, node: any}>}} */
function compararResultados(desktop, node) {
	const diferencas = [];
	const numero = (item, campo, a, b) => { if (!duas(a).eq(duas(b))) diferencas.push({ item, campo, desktop: a, node: b }); };
	const letras = (item, campo, a, b) => { if (texto(a) !== texto(b)) diferencas.push({ item, campo, desktop: a, node: b }); };

	for (const c of TOTAIS) numero(null, c, desktop[c], node[c]);
	const pd = Array.isArray(desktop.produtos) ? desktop.produtos : [];
	const pn = Array.isArray(node.produtos) ? node.produtos : [];
	if (pd.length !== pn.length) diferencas.push({ item: null, campo: 'quantidade_de_itens', desktop: pd.length, node: pn.length });
	for (let i = 0; i < Math.min(pd.length, pn.length); i++) {
		const seq = pd[i].item !== undefined ? pd[i].item : i + 1;
		for (const c of ITEM_NUMERICOS) numero(seq, c, pd[i][c], pn[i][c]);
		for (const c of ITEM_TEXTOS) letras(seq, c, pd[i][c], pn[i][c]);
	}
	return { iguais: diferencas.length === 0, diferencas };
}

module.exports = { compararResultados, TOTAIS, ITEM_NUMERICOS, ITEM_TEXTOS };
