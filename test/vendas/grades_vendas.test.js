/* CRM e BI > Segmentação de grade (controllers/vendas/grades_vendas.js): chave da linha e período do ano anterior. */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
const { lerChave, anoAnterior } = require('../../controllers/vendas/grades_vendas');

describe('chave da grade escolhida', () => {
	test('grade e produto sem grade', () => {
		expect(lerChave('G12')).toEqual({ tipo: 'grade', codigo: 12, chave: 'G12' });
		expect(lerChave('p007')).toEqual({ tipo: 'produto', codigo: 7, chave: 'P7' });
	});
	test('inválida vira null (gráficos de todas)', () => {
		for (const v of ['', null, 'X1', 'G', 'G1;DROP', '12', 'G-1']) expect(lerChave(v)).toBeNull();
	});
});

describe('mesmo período do ano anterior', () => {
	test('datas comuns e 29 de fevereiro', () => {
		expect(anoAnterior('2026-11-18')).toBe('2025-11-18');
		expect(anoAnterior('2028-02-29')).toBe('2027-02-28');
		expect(anoAnterior('2026-01-01')).toBe('2025-01-01');
	});
});
