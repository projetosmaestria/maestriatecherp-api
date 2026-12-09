/*
 * Controller do Dashboard de metas (controllers/vendas/meta_venda: dashboard e dashboardNotas), sem banco: exige a
 * 393.06, repassa a trava da 033.17 e as empresas liberadas ao serviço e responde 404 para meta inexistente.
 * Rodar: npx jest test/vendas/meta_venda_dashboard_controller
 */
jest.mock('../../utils/helper.util', () => ({
	verificarPermissao: jest.fn(),
	verificarDecodificarPk: (v) => v,
	verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/filiais_usuario', () => ({
	condicao: jest.fn(async (req, coluna) => ` AND ${coluna} IN (1)`),
	liberada: jest.fn(async () => true),
	permitidas: jest.fn(async () => [1, 3]),
}));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn() }));
jest.mock('../../services/vendas/meta_venda', () => ({
	dashboard: { painel: jest.fn(), notas: jest.fn(), metasDoDashboard: jest.fn() },
	periodo: { periodo: jest.fn() },
	catalogo: {},
}));

const helper = require('../../utils/helper.util');
const servico = require('../../services/vendas/meta_venda');
const controller = require('../../controllers/vendas/meta_venda');

function resposta() {
	const res = { statusCode: 200, corpo: null };
	res.status = (s) => { res.statusCode = s; return res; };
	res.json = (c) => { res.corpo = c; return res; };
	return res;
}
const permissoes = (lista) => helper.verificarPermissao.mockImplementation(async (codigo) => lista.includes(codigo));

describe('dashboard', () => {
	test('sem a 393.06: 403 com o caminho da permissão', async () => {
		permissoes([]);
		const res = resposta();
		await controller.dashboard({ params: { id: '5' }, query: {}, userId: 7 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '393.06' });
		expect(res.corpo.message).toContain('Dashboard de Metas (393.06)');
		expect(servico.dashboard.painel).not.toHaveBeenCalled();
	});

	test('com a 393.06 e sem a 033.17: o serviço recebe restrito, o usuário e as empresas liberadas', async () => {
		permissoes(['393.06']);
		servico.dashboard.painel.mockResolvedValue({ meta: { codigo: 5 } });
		const res = resposta();
		await controller.dashboard({ params: { id: '5' }, query: { empresa: '1' }, userId: 7 }, res);
		expect(res.statusCode).toBe(200);
		const [id, q, ctx] = servico.dashboard.painel.mock.calls[0];
		expect(id).toBe(5);
		expect(q).toEqual({ empresa: '1' });
		expect(ctx).toMatchObject({ restrito: true, usuario: 7, filiais: ' AND CN.FILIAL IN (1)', filiaisEmpresa: ' AND e.FILIAL IN (1)' });
		expect(await ctx.empresaLiberada(1)).toBe(true);
	});

	test('com a 033.17: não restrito; meta inexistente responde 404', async () => {
		permissoes(['393.06', '033.17']);
		servico.dashboard.painel.mockResolvedValue(null);
		const res = resposta();
		await controller.dashboard({ params: { id: '99' }, query: {}, userId: 7 }, res);
		expect(servico.dashboard.painel.mock.calls[0][2].restrito).toBe(false);
		expect(res.statusCode).toBe(404);
	});

	test('notas: mesma permissão e a mesma trava', async () => {
		permissoes(['393.06']);
		servico.dashboard.notas.mockResolvedValue({ total: 0, limite: false, data: [] });
		const res = resposta();
		await controller.dashboardNotas({ params: { id: '5' }, query: { vendedor: '3' }, userId: 7 }, res);
		expect(res.statusCode).toBe(200);
		expect(servico.dashboard.notas.mock.calls[0][2]).toMatchObject({ restrito: true, usuario: 7 });
	});

	test('metas do seletor: metas de todas as empresas e das liberadas', async () => {
		permissoes(['393.06']);
		servico.dashboard.metasDoDashboard.mockResolvedValue({ atual: 0, data: [] });
		const res = resposta();
		await controller.dashboardMetas({ query: {}, userId: 7 }, res);
		expect(res.statusCode).toBe(200);
		expect(servico.dashboard.metasDoDashboard.mock.calls[0][0]).toMatchObject({ restrito: true, filiaisMeta: ' AND m.LIG_ID_FILIAL IN (0, 1,3)' });
	});
});

describe('metas do Dashboard de vendedores (periodo)', () => {
	beforeEach(() => servico.periodo.periodo.mockReset().mockResolvedValue({ resumo: {} }));

	test('sem 721.01 e sem 393.06: 403 com o caminho do Dashboard de vendedores', async () => {
		permissoes([]);
		const res = resposta();
		await controller.periodo({ query: {}, userId: 7 }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo).toMatchObject({ permissao: '721.01' });
		expect(servico.periodo.periodo).not.toHaveBeenCalled();
	});

	test('só com 721.01: só o próprio vendedor e o próprio departamento', async () => {
		permissoes(['721.01']);
		const res = resposta();
		await controller.periodo({ query: { mes: '11' }, userId: 7 }, res);
		expect(res.statusCode).toBe(200);
		expect(servico.periodo.periodo.mock.calls[0][1]).toMatchObject({ usuario: 7, vendedorRestrito: true, departamentoRestrito: true, filiais: ' AND CN.FILIAL IN (1)' });
	});

	test('393.06 com 017.13: outros vendedores do departamento; com 017.83: todos', async () => {
		permissoes(['393.06', '017.13']);
		await controller.periodo({ query: {}, userId: 7 }, resposta());
		expect(servico.periodo.periodo.mock.calls[0][1]).toMatchObject({ vendedorRestrito: false, departamentoRestrito: true });
		permissoes(['721.01', '017.83']);
		await controller.periodo({ query: {}, userId: 7 }, resposta());
		expect(servico.periodo.periodo.mock.calls[1][1]).toMatchObject({ vendedorRestrito: false, departamentoRestrito: false });
	});
});
