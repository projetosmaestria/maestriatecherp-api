/*
 * Opção do Simples para IBS/CBS (utils/opcao_simples_ibscbs.js): validação, leitura e gravação só com a coluna na base
 * (scripts_banco/script_reforma_tributaria_cadastros.sql). Sem banco.
 * Rodar: npx jest test/utils/opcao_simples_ibscbs.test.js
 */
process.env.MULTI_EMPRESA = 'N';
process.env.DB_PREFIX = 'teste';

const mockConsultas = [];
let mockColuna = true;
let mockValor = 'SIMPLES_FORA_DAS';

jest.mock('../../databases/sq_publico', () => ({
	query: jest.fn(async (sql, op = {}) => {
		mockConsultas.push({ sql: String(sql).replace(/\s+/g, ' '), valores: op.replacements });
		return /^SELECT/.test(String(sql).trim()) ? [{ v: mockValor }] : [];
	}),
}));
jest.mock('../../services/ppcp/roteiro', () => ({ temColuna: jest.fn(async () => mockColuna) }));

const opcao = require('../../utils/opcao_simples_ibscbs');

beforeEach(() => { mockConsultas.length = 0; mockColuna = true; mockValor = 'SIMPLES_FORA_DAS'; });

test('validar: só SIMPLES_DENTRO_DAS, SIMPLES_FORA_DAS e SIMPLES_MEI (minúscula aceita); ausente não valida', () => {
	expect(opcao.validar(undefined)).toBeNull();
	expect(opcao.validar('simples_mei')).toBeNull();
	expect(opcao.validar('M')).toBe('Simples: IBS/CBS inválido');
	expect(opcao.validar('X')).toBe('Simples: IBS/CBS inválido');
	expect(opcao.validar('')).toBe('Simples: IBS/CBS inválido');
	expect(opcao.normalizar(' simples_fora_das ')).toBe('SIMPLES_FORA_DAS');
});

test('ler e gravar com a coluna na base', async () => {
	expect(await opcao.ler('cad_forn', 7)).toBe('SIMPLES_FORA_DAS');
	mockValor = null;
	expect(await opcao.ler('cad_forn', 7)).toBe('SIMPLES_DENTRO_DAS');
	expect(await opcao.gravar('cad_forn', 7, 'simples_mei')).toBe(true);
	const upd = mockConsultas.find((c) => c.sql.startsWith('UPDATE'));
	expect(upd.sql).toBe('UPDATE cad_forn SET OPCAO_SIMPLES_IBSCBS = :v WHERE CODIGO = :codigo');
	expect(upd.valores).toEqual({ v: 'SIMPLES_MEI', codigo: 7 });
});

test('sem a coluna, sem valor ou tabela fora da lista: nada é lido nem gravado', async () => {
	mockColuna = false;
	expect(await opcao.ler('cad_clie', 7)).toBe('SIMPLES_DENTRO_DAS');
	expect(await opcao.gravar('cad_clie', 7, 'SIMPLES_FORA_DAS')).toBe(false);
	mockColuna = true;
	expect(await opcao.gravar('cad_forn', 7, undefined)).toBe(false);
	expect(await opcao.gravar('cad_forn', 0, 'SIMPLES_FORA_DAS')).toBe(false);
	expect(await opcao.disponivel('cad_prod')).toBe(false);
	expect(mockConsultas).toEqual([]);
});
