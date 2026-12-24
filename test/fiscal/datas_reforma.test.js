const d = require('../../services/fiscal/datas_reforma');

describe('datas da reforma tributária', () => {
	test('alíquotas sugeridas: as de 2026 até 31/12/2026 e as de 2027 desde 01/01/2027', () => {
		expect(d.aliquotasDaData('2026-12-31')).toEqual({ ibs_estadual: 0.1, ibs_municipal: 0, cbs: 0.9 });
		expect(d.aliquotasDaData(new Date(2027, 0, 1))).toEqual({ ibs_estadual: 0.05, ibs_municipal: 0.05, cbs: 10.4 });
	});
	test('a cobrança começa em 01/03/2027, não em 01/01', () => {
		expect(d.cobrancaIniciada('2027-01-01')).toBe(false);
		expect(d.cobrancaIniciada(new Date(2027, 1, 28, 23, 59))).toBe(false);
		expect(d.cobrancaIniciada('2027-03-01 00:00:00')).toBe(true);
	});
});
