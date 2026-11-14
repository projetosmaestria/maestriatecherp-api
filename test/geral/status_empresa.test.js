/*
 * Listas de status por empresa (services/parametro/status_empresa.js) e a aba do aplicativo (POST/GET
 * /empresa_parametros, services/parametro/empresa_parametros.js): separação no celular e conferência no SAX
 * Separação, cada uma na sua tabela, sem uma sobrescrever a outra. Sem banco. Rodar: npx jest test/geral/status_empresa
 */
const mockChamadas = [];
let mockTabelas = ['empresa_param_status_separacao', 'empresa_param_status_conferencia'];
let mockGravadas = {};
jest.mock('../../databases/sq_principal', () => ({
	query: jest.fn(async (sql, op = {}) => {
		mockChamadas.push({ sql, op });
		const r = op.replacements || {};
		const show = /SHOW TABLES LIKE '(\w+)'/.exec(sql);
		if (show) return mockTabelas.includes(show[1]) ? [{ t: show[1] }] : [];
		if (/cad_status WHERE CODIGO IN/.test(sql)) return r.codigos.filter((c) => c < 900).map((codigo) => ({ codigo }));
		const sel = /FROM (empresa_param_status_\w+) WHERE empresa_id IN/.exec(sql);
		if (sel) return (mockGravadas[sel[1]] || []).map((status_id) => ({ empresa_id: r.filiais[0], status_id }));
		const del = /DELETE FROM (empresa_param_status_\w+)/.exec(sql);
		if (del) { mockGravadas[del[1]] = []; return []; }
		const ins = /INSERT INTO (empresa_param_status_\w+)/.exec(sql);
		if (ins) { mockGravadas[ins[1]] = Object.keys(r).filter((k) => /^s\d+$/.test(k)).map((k) => r[k]); return []; }
		return [];
	}),
	transaction: jest.fn(async (fn) => fn('T')),
}));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'demo', banco: (n) => `demo_${n}`, config: () => '', multiEmpresa: () => false }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v }));
jest.mock('../../models/parametro/empresa_parametros', () => ({
	findOne: jest.fn(async () => ({ dataValues: { id: 1, empresa_id: 1, whatsapp_webhook_chave: 'k' }, whatsapp_webhook_chave: 'k', update: jest.fn() })),
	create: jest.fn(),
	sequelize: { query: jest.fn(async () => [{ n: 0 }]) },
}));
jest.mock('../../models/vendas/status', () => ({
	findAll: jest.fn(async ({ where }) => where.codigo.map((codigo) => ({ codigo, descricao: `Status ${codigo}`, cor: 0 }))),
}));
jest.mock('../../services/financeiro/whatsapp_aprovacao', () => ({ MENSAGEM_PADRAO: 'x', MARCADORES: [] }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../services/parametro/empresa', () => ({ liberada: jest.fn(async () => true) }));
jest.mock('../../services/integracao/xkeychat', () => ({ situacao: jest.fn(async () => null) }));

const statusEmpresa = require('../../services/parametro/status_empresa');
const service = require('../../services/parametro/empresa_parametros');
const { _teste: controller } = require('../../controllers/parametro/empresa_parametros');

beforeEach(() => {
	mockChamadas.length = 0;
	mockTabelas = ['empresa_param_status_separacao', 'empresa_param_status_conferencia'];
	mockGravadas = { empresa_param_status_separacao: [1, 3], empresa_param_status_conferencia: [7] };
});

describe('status_empresa', () => {
	test('só aceita as duas tabelas de status', async () => {
		await expect(statusEmpresa.ler('empresas', [1])).rejects.toThrow(/desconhecida/);
		await expect(statusEmpresa.gravar('cad_orca', 1, [1])).rejects.toThrow(/desconhecida/);
	});
	test('gravar troca a lista numa transação, sem repetidos e em ordem', async () => {
		expect(await statusEmpresa.gravar(statusEmpresa.TABELAS.conferencia, 1, [9, '4', 9])).toEqual([4, 9]);
		expect(mockGravadas.empresa_param_status_conferencia).toEqual([4, 9]);
		expect(mockGravadas.empresa_param_status_separacao).toEqual([1, 3]);
		expect(mockChamadas.filter((c) => /DELETE|INSERT/.test(c.sql)).every((c) => c.op.transaction === 'T')).toBe(true);
	});
	test('lista vazia apaga as linhas (todos os status)', async () => {
		await statusEmpresa.gravar(statusEmpresa.TABELAS.conferencia, 1, []);
		expect(mockGravadas.empresa_param_status_conferencia).toEqual([]);
		expect(mockChamadas.some((c) => /INSERT/.test(c.sql))).toBe(false);
	});
	test('inexistentes e a mensagem', async () => {
		expect(await statusEmpresa.inexistentes([1, 950, 990])).toEqual([950, 990]);
		expect(statusEmpresa.mensagemInexistentes([950])).toBe('status 950 não existe');
		expect(statusEmpresa.mensagemInexistentes([])).toBe('');
	});
});

describe('POST/GET /empresa_parametros com as duas listas', () => {
	test('GET devolve as duas listas com descrição', async () => {
		const r = await service.obterPorEmpresa(1, 'http://x');
		expect(r.status_separacao.map((s) => s.codigo)).toEqual([1, 3]);
		expect(r.status_conferencia).toEqual([{ id: 7, codigo: 7, descricao: 'Status 7', cor: 0 }]);
	});
	test('grava só a lista enviada; a outra fica como estava', async () => {
		await service.salvar({ empresa_id: 1, status_conferencia: [{ codigo: 5 }, 2] }, 'http://x');
		expect(mockGravadas.empresa_param_status_conferencia).toEqual([2, 5]);
		expect(mockGravadas.empresa_param_status_separacao).toEqual([1, 3]);
		await service.salvar({ empresa_id: 1, status_separacao: [4] }, 'http://x');
		expect(mockGravadas.empresa_param_status_separacao).toEqual([4]);
		expect(mockGravadas.empresa_param_status_conferencia).toEqual([2, 5]);
	});
	test('status que não existe: 422 e nada é gravado', async () => {
		await expect(service.salvar({ empresa_id: 1, status_separacao: [4], status_conferencia: [950] }, 'http://x'))
			.rejects.toMatchObject({ status: 422, message: 'Status disponíveis para conferência (SAX Separação): status 950 não existe' });
		expect(mockGravadas.empresa_param_status_separacao).toEqual([1, 3]);
	});
	test('sem a tabela da conferência: lista vazia passa; com status, 422 pedindo o script', async () => {
		mockTabelas = ['empresa_param_status_separacao'];
		await service.salvar({ empresa_id: 1, status_separacao: [2], status_conferencia: [] }, 'http://x');
		expect(mockGravadas.empresa_param_status_separacao).toEqual([2]);
		await expect(service.salvar({ empresa_id: 1, status_conferencia: [2] }, 'http://x')).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/aplicar o script do banco/) });
	});
	test('log: as listas entram com código e descrição', () => {
		const log = controller.paraLog({ status_separacao: [], status_conferencia: [{ codigo: 7, descricao: ' Liberado ' }] });
		expect(log.status_separacao).toBe('Todos os status');
		expect(log.status_conferencia).toBe('7 - Liberado');
	});
});
