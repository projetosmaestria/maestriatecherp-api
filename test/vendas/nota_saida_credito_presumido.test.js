/*
 * Crédito presumido do item na nota de saída manual (23/12/2026), sem banco: leitura do corpo, conferência do código como o
 * esquema da NF-e (8 ou 10 caracteres) e o texto do log. A gravação das colunas está em nota_saida.test.js.
 * Rodar: npx jest test/vendas/nota_saida_credito_presumido
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(async () => []), define: jest.fn(() => ({})) }));
const regras = require('../../services/vendas/nota_saida/regras');

const ler = (credito_presumido) => regras.normalizar({ produtos: [{ produto: 1, credito_presumido }] }).produtos[0].creditoPresumido;
const conferir = (c) => regras.conferirCreditoPresumido('Item 1', ler(c));

test('corpo: código em maiúsculas, 2 casas; vazio é sem crédito', () => {
	expect(ler({ codigo: ' sc850048 ', percentual: 2.505, valor: '30.129' })).toEqual({ codigo: 'SC850048', percentual: 2.51, valor: 30.13 });
	for (const v of [undefined, null, 'x', {}, { codigo: '', percentual: 0, valor: 0 }]) expect(ler(v)).toBeNull();
	expect(conferir(undefined)).toEqual([]);
});

test('código com 8 ou 10 letras e números, percentual de 0 a 100 e valor maior que zero', () => {
	expect(conferir({ codigo: 'SC850048', percentual: 0, valor: 1 })).toEqual([]);
	expect(conferir({ codigo: 'PR10000001', percentual: 100, valor: 1 })).toEqual([]);
	for (const codigo of ['', 'SC85004', 'SC8500481', 'SC10000066X', 'SC 85004', 'SC85004Ç']) {
		expect(conferir({ codigo, percentual: 1, valor: 1 })).toEqual([expect.stringMatching(/8 ou 10/)]);
	}
	expect(conferir({ codigo: 'SC850048', percentual: 101, valor: 0 })).toHaveLength(2);
	expect(conferir({ codigo: 'SC850048', percentual: -1, valor: -5 })).toHaveLength(2);
});

test('log descreve só os itens com crédito', () => {
	expect(regras.descreverCreditos([{ numero: 1, creditoPresumido: null }, { numero: 2, creditoPresumido: { codigo: 'SC850048', percentual: 2.5, valor: 30 } }]))
		.toBe('Item 2: SC850048, 2,5%, R$ 30,00');
	expect(regras.descreverCreditos([])).toBe('');
});
