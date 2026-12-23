/* Tabelas de preços: Copiar Para e atualizar pela base (controllers/compra/tabela_preco_acoes.js), sem banco. */
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v, verificarPermissao: jest.fn(async () => true) }));
const { impedimento, MAX_DESTINOS } = require('../../controllers/compra/tabela_preco_acoes')._interno;

describe('impedimento da cópia de tabela', () => {
	const origem = { codigo: 5, tabela_base_id: 1 };
	test('não copia sobre ela mesma nem sobre a própria base', () => {
		expect(impedimento(origem, { codigo: '5', dependentes: 0 })).toMatch(/própria tabela/);
		expect(impedimento(origem, { codigo: '1', dependentes: 0 })).toMatch(/tabela base/);
	});
	test('só um nível de dependência', () => {
		expect(impedimento(origem, { codigo: 8, dependentes: 2 })).toMatch(/um nível/);
		expect(impedimento({ codigo: 5, tabela_base_id: '0' }, { codigo: 8, dependentes: 2 })).toBe('');
	});
	test('destino livre passa', () => {
		expect(impedimento(origem, { codigo: 8, dependentes: 0 })).toBe('');
		expect(MAX_DESTINOS).toBeGreaterThan(0);
	});
});
