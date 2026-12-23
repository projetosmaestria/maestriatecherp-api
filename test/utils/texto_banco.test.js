const { textoBanco } = require('../../utils/texto_banco');

describe('texto de coluna binária (desktop em latin1, MaestriaTech em UTF-8)', () => {
	test('lê os dois formatos com os acentos certos', () => {
		expect(textoBanco(Buffer.from('Manutenção - 1ª parcela', 'utf8'))).toBe('Manutenção - 1ª parcela');
		expect(textoBanco(Buffer.from('Manutenção - 1ª parcela', 'latin1'))).toBe('Manutenção - 1ª parcela');
	});
	test('texto comum, vazio e nulo', () => {
		expect(textoBanco('já é texto')).toBe('já é texto');
		expect(textoBanco(Buffer.alloc(0))).toBe('');
		expect(textoBanco(null)).toBe('');
		expect(textoBanco(undefined)).toBe('');
	});
});
