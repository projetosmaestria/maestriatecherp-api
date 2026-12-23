/* Valores exatos do documento sobre o resultado do cálculo (services/fiscal/tributacao/valores_informados.js). */
const { aplicarNoItem } = require('../../services/fiscal/tributacao/valores_informados');

const zero = () => ({ base: 0, valor: 0 });
const item = () => ({
	valorProdutos: 100, desconto: 10, frete: 0, seguro: 0, outras: 0, total: 90, icms: { base: 90, valor: 10.8 }, icmsSt: zero(), fcp: zero(), fcpSt: { ...zero(), somarTotalNota: false },
	ipi: { base: 90, valor: 4.5, valorDevolvido: 0 }, ii: zero(), pis: zero(), cofins: zero(), monofasico: zero(), ibscbs: { cst: '000', base: 1 },
});
test('sem valores, o item fica como está', () => { const i = item(); expect(aplicarNoItem(i, null)).toBe(i); });
test('troca só os grupos informados e soma o total de novo', () => {
	const r = aplicarNoItem(item(), { frete: 5, icms: { base: 95, valor: 11.41 }, icmsSt: { base: 130, valor: 14 }, fcpSt: { base: 130, valor: 2 } });
	expect(r.icms).toMatchObject({ base: 95, valor: 11.41 });
	expect(r.ipi.valor).toBe(4.5);
	expect(r.total).toBe(115.5); // 100 - 10 + 5 + 4,50 + 14 + 2
});
test('IBS/CBS com situação que a tabela não aceita fica o calculado', () => {
	expect(aplicarNoItem(item(), { ibscbs: { cst: '999', base: 50 } }).ibscbs.cst).toBe('000');
	expect(aplicarNoItem(item(), { ibscbs: { cst: '200', base: 50 } }).ibscbs).toMatchObject({ cst: '200', base: 50, regular: { cbs: { valor: 0 } } });
});
