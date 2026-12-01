/*
 * Importação de contas a pagar (controllers/financeiro/contas_pagar_importacao.js): leitura dos valores da planilha no
 * layout do desktop (números no formato brasileiro ou do Excel, datas DD/MM/AAAA, AAAA-MM-DD ou número de série do Excel,
 * competência) e o cabeçalho. Rodar: npx jest test/financeiro/contas_pagar_importacao
 */
const { numero, codigo, data, competencia, normalizarCabecalho, COLUNAS } = require('../../controllers/financeiro/contas_pagar_importacao')._interno;

test('números: formato brasileiro, ponto decimal e valor do Excel', () => {
	expect(numero('1.234,56')).toBe(1234.56);
	expect(numero('1234,5')).toBe(1234.5);
	expect(numero('1234.56')).toBe(1234.56);
	expect(numero('R$ 10,00')).toBe(10);
	expect(numero(12.3)).toBe(12.3);
	expect(Number.isNaN(numero('abc'))).toBe(true);
	expect(Number.isNaN(numero(''))).toBe(true);
});

test('códigos: vazio é zero, decimal ou texto é inválido', () => {
	expect(codigo('')).toBe(0);
	expect(codigo(' 15 ')).toBe(15);
	expect(Number.isNaN(codigo('1,5'))).toBe(true);
	expect(Number.isNaN(codigo('x'))).toBe(true);
});

test('datas: DD/MM/AAAA, DD/MM/AA, AAAA-MM-DD e número de série do Excel; inválida = null', () => {
	expect(data('05/11/2026')).toBe('2026-11-05');
	expect(data('5/1/26')).toBe('2026-01-05');
	expect(data('2026-11-05')).toBe('2026-11-05');
	expect(data(46010)).toBe('2025-12-19');
	expect(data('')).toBe('');
	expect(data('31/02/2026')).toBeNull();
	expect(data('amanhã')).toBeNull();
});

test('competência: MM/AAAA, AAAA-MM ou data', () => {
	expect(competencia('3/2026')).toBe('03/2026');
	expect(competencia('2026-11')).toBe('11/2026');
	expect(competencia('20/11/2026')).toBe('11/2026');
	expect(competencia('')).toBe('');
	expect(competencia('13/2026')).toBeNull();
});

test('cabeçalho do desktop, sem diferenciar maiúsculas, acentos e espaços', () => {
	expect(COLUNAS).toHaveLength(16);
	expect(normalizarCabecalho(' plano financeiro ')).toBe('PLANO_FINANCEIRO');
	expect(normalizarCabecalho('Competência')).toBe('COMPETENCIA');
});
