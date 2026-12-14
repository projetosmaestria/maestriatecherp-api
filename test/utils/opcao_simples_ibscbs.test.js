/*
 * Opção do Simples para IBS/CBS (utils/opcao_simples_ibscbs.js): validação, leitura e gravação só com a coluna na base
 * (scripts_banco/script_reforma_tributaria_cadastros.sql). Sem banco.
 * Rodar: npx jest test/utils/opcao_simples_ibscbs.test.js
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockConsultas = [];
let mockColuna = true;
let mockValor = 'H';

jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql, op = {}) => {
		mockConsultas.push({ sql: String(sql).replace(/\s+/g, ' '), valores: op.replacements });
		return /^SELECT/.test(String(sql).trim()) ? [{ v: mockValor }] : [];
	}),
}));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => mockColuna) }));

const opcao = require('../../utils/opcao_simples_ibscbs');

beforeEach(() => { mockConsultas.length = 0; mockColuna = true; mockValor = 'H'; });

test('validar: só T, H e M (minúscula aceita); ausente não valida', () => {
	expect(opcao.validar(undefined)).toBeNull();
	expect(opcao.validar('m')).toBeNull();
	expect(opcao.validar('X')).toBe('Simples: IBS/CBS inválido');
	expect(opcao.validar('')).toBe('Simples: IBS/CBS inválido');
	expect(opcao.normalizar(' h ')).toBe('H');
});

test('ler e gravar com a coluna na base', async () => {
	expect(await opcao.ler('cad_forn', 7)).toBe('H');
	mockValor = null;
	expect(await opcao.ler('cad_forn', 7)).toBe('T');
	expect(await opcao.gravar('cad_forn', 7, 'm')).toBe(true);
	const upd = mockConsultas.find((c) => c.sql.startsWith('UPDATE'));
	expect(upd.sql).toBe('UPDATE cad_forn SET OPCAO_SIMPLES_IBSCBS = :v WHERE CODIGO = :codigo');
	expect(upd.valores).toEqual({ v: 'M', codigo: 7 });
});

test('sem a coluna, sem valor ou tabela fora da lista: nada é lido nem gravado', async () => {
	mockColuna = false;
	expect(await opcao.ler('cad_clie', 7)).toBe('T');
	expect(await opcao.gravar('cad_clie', 7, 'H')).toBe(false);
	mockColuna = true;
	expect(await opcao.gravar('cad_forn', 7, undefined)).toBe(false);
	expect(await opcao.gravar('cad_forn', 0, 'H')).toBe(false);
	expect(await opcao.disponivel('cad_prod')).toBe(false);
	expect(mockConsultas).toEqual([]);
});
