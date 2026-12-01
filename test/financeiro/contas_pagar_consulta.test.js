/*
 * Lista de contas a pagar (GET /contas_pagar, controllers/financeiro/contas_pagar.js index): exige a 115.01 (Consultar),
 * como o GET /:id — antes devolvia os títulos a quem não tinha a permissão (a tela inicial antiga de Projetos mostrava
 * as despesas). Sem a permissão: 403 com o caminho e nenhuma consulta. Com ela: lista só das empresas liberadas.
 * Sem banco. Rodar: npx jest test/financeiro/contas_pagar_consulta.test.js
 */
const mockModelo = () => ({ belongsTo: jest.fn(), hasMany: jest.fn(), hasOne: jest.fn(), belongsToMany: jest.fn(), prototype: {}, findOne: jest.fn(), findAll: jest.fn(async () => []) });
jest.mock('../../databases/sq_financeiro', () => ({ define: jest.fn(() => mockModelo()), transaction: jest.fn(async (fn) => fn('T')), query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../databases/sq_principal', () => ({ define: jest.fn(() => mockModelo()), query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_publico', () => ({ define: jest.fn(() => mockModelo()), query: jest.fn(async () => []) }));
jest.mock('../../models/financeiro/contas_pagar', () => ({ findAll: jest.fn(async () => []), findOne: jest.fn(), count: jest.fn(async () => 0) }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => n, prefixo: () => 'teste' }));
jest.mock('../../utils/filiais_usuario', () => ({
	permitidas: jest.fn(async () => [1]), liberada: jest.fn(async (req, f) => Number(f) === 1), condicao: jest.fn(async () => ''),
}));
jest.mock('../../utils/fornecedor_colaborador', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../services/financeiro/alcada/motor', () => ({ titulosDoAprovador: jest.fn(async () => []) }));

const helper = require('../../utils/helper.util');
const ContasPagar = require('../../models/financeiro/contas_pagar');
const controller = require('../../controllers/financeiro/contas_pagar');

function pedir(fn, req) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			status(c) { this.statusCode = c; return this; },
			json(d) { resolve({ status: this.statusCode, body: d }); },
			send(d) { resolve({ status: this.statusCode, body: d }); },
		};
		fn({ userId: 9, headers: {}, query: {}, params: {}, body: {}, ...req }, res);
	});
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
});

describe('GET /contas_pagar (lista)', () => {
	test('sem 115.01: 403 com o caminho e nenhuma consulta', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '115.01');
		const r = await pedir(controller.index, { query: { projeto: '7' } });
		expect(r.status).toBe(403);
		expect(r.body.message).toMatch('115 - Geral');
		expect(r.body.message).toMatch('Consultar (115.01)');
		expect(ContasPagar.findAll).not.toHaveBeenCalled();
		expect(ContasPagar.count).not.toHaveBeenCalled();
	});

	test('sem 115.01 também na contagem (somente_total=1)', async () => {
		helper.verificarPermissao.mockImplementation(async (c) => c !== '115.01');
		const r = await pedir(controller.index, { query: { somente_total: '1' } });
		expect(r.status).toBe(403);
	});

	test('com 115.01: lista só das empresas liberadas', async () => {
		const r = await pedir(controller.index, { query: { projeto: '7' } });
		expect(r.status).toBe(200);
		expect(r.body).toMatchObject({ total: 0, data: [] });
		const { Op } = require('sequelize');
		const condicoes = ContasPagar.findAll.mock.calls[0][0].where[Op.and];
		expect(condicoes.some((c) => c.filial && c.filial[Op.in] && c.filial[Op.in].join() === '1')).toBe(true);
		expect(condicoes.some((c) => c.id_projeto === '7')).toBe(true);
	});

	test('empresa pedida que não está liberada: 403 (regra que já existia na lista)', async () => {
		const r = await pedir(controller.index, { query: { filial: '2' } });
		expect(r.status).toBe(403);
		expect(ContasPagar.findAll).not.toHaveBeenCalled();
	});
});
