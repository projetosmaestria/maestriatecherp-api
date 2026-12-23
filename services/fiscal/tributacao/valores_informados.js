const { num, arred } = require('./numero');

/*
 * Valores exatos informados para o item (nota de entrada pelo XML do fornecedor, services/compra/xml_nota): substituem,
 * no resultado do cálculo, as bases e os valores dos grupos que vieram. O emissor arredonda do jeito dele, e a nota de
 * entrada tem de ficar com os valores do documento. Os totais são somados de novo por quem chama (calculo/totais.js).
 */

// Situações do IBS/CBS que mvto_produtos_ibscbs aceita; fora delas fica o calculado pela regra
const CST_IBSCBS = ['000', '200', '221', '222', '400', '410', '510', '515', '550', '620', '800', '810', '811', '820', '830'];
const CST_REGULAR = CST_IBSCBS.filter((c) => !['221', '222', '400', '820'].includes(c));

const GRUPOS = ['icmsSt', 'fcp', 'fcpSt', 'ipi', 'pis', 'cofins', 'ii', 'monofasico'];
const numericos = (g) => Object.fromEntries(Object.entries(g || {}).map(([k, v]) => [k, num(v)]));

/** Total do item pela mesma fórmula de calculo/item.js. */
function totalDoItem(i) {
	return arred(num(i.valorProdutos) - num(i.desconto) + num(i.frete) + num(i.seguro) + num(i.outras) + num(i.ipi.valor) + num(i.ipi.valorDevolvido)
		+ num(i.icmsSt.valor) + (i.fcpSt.somarTotalNota ? num(i.fcpSt.valor) : 0) + num(i.icms.recolhimento && i.icms.recolhimento.valor)
		- num(i.icms.desoneracao && i.icms.desoneracao.valor) + (i.pis.somarTotalNota ? num(i.pis.valor) : 0) + (i.cofins.somarTotalNota ? num(i.cofins.valor) : 0));
}

/** Resultado de um item (calculo/item.js) com os valores informados. Pura. */
function aplicarNoItem(item, v) {
	if (!v || typeof v !== 'object') return item;
	const r = { ...item };
	for (const campo of ['frete', 'seguro', 'outras']) if (v[campo] !== undefined) r[campo] = num(v[campo]);
	if (v.icms) {
		const { desonerado, creditoSimples, ...resto } = v.icms;
		r.icms = {
			...item.icms, ...numericos(resto),
			desoneracao: { ...(item.icms.desoneracao || {}), valor: num(desonerado) },
			creditoSimples: { ...(item.icms.creditoSimples || {}), ...numericos(creditoSimples) },
		};
	}
	for (const g of GRUPOS) if (v[g]) r[g] = { ...(item[g] || {}), ...numericos(v[g]) };
	if (v.fcpSt) r.fcpSt.somarTotalNota = true; // o FCP-ST destacado no documento faz parte do total dele
	if (v.ibscbs && CST_IBSCBS.includes(String(v.ibscbs.cst))) {
		const regular = v.ibscbs.regular || {};
		r.ibscbs = {
			...item.ibscbs, regraId: 0, ...v.ibscbs,
			regular: CST_REGULAR.includes(String(regular.cst)) ? regular : { ibsEstadual: { aliquota: 0, valor: 0 }, ibsMunicipal: { aliquota: 0, valor: 0 }, cbs: { aliquota: 0, valor: 0 } },
		};
	}
	r.total = totalDoItem(r);
	if (r.importacao) r.importacao = { ...r.importacao, totalIgualBaseIcms: false, totalCalculado: r.total };
	return r;
}

module.exports = { aplicarNoItem, CST_IBSCBS, CST_REGULAR };
