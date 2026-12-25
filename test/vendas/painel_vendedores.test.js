/*
 * Travas do Dashboard de vendedores (services/vendas/painel_vendedores) no saldo da conta corrente e no escopo comum.
 * Rodar: npx jest test/vendas/painel_vendedores
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), define: jest.fn(() => ({ findAll: jest.fn() })) }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const o = f(); return () => o; } }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(), verificarDecodificarPk: (v) => v }));
jest.mock('../../utils/filiais_usuario', () => ({ permitidas: jest.fn(), liberada: jest.fn() }));

const db = require('../../databases/sq_financeiro');
const helper = require('../../utils/helper.util');
const filiais = require('../../utils/filiais_usuario');
const painel = require('../../services/vendas/painel_vendedores');
const Lancamento = require('../../models/financeiro/lancamento_conta_corrente');
const { saldo } = require('../../controllers/financeiro/lancamento_conta_corrente');

const req = (query = {}) => ({ userId: 7, query });
const permissoes = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => codigos.includes(c));
const resposta = () => { const r = { codigo: 200 }; r.status = (c) => { r.codigo = c; return r; }; r.json = (d) => { r.corpo = d; return r; }; return r; };

beforeEach(() => {
	jest.clearAllMocks();
	filiais.permitidas.mockResolvedValue(null);
	filiais.liberada.mockResolvedValue(true);
	db.query.mockImplementation(async (sql) => (/DEPARTAMENTO_ID, 0\) AS d/.test(sql) ? [{ d: 5 }] : [{ c: 7 }, { c: 8 }]));
	Lancamento.findAll.mockResolvedValue([]);
});

describe('escopo', () => {
	test('sem 721.01 nem 393.06: 403 com o caminho', async () => {
		permissoes('017.83');
		await expect(painel.escopo(req(), {})).rejects.toMatchObject({ status: 403, permissao: '721.01', message: expect.stringContaining('721.01') });
	});

	test('com 017.83 vê todos ou os pedidos', async () => {
		permissoes('721.01', '017.83');
		expect(await painel.escopo(req(), {})).toEqual({ vendedores: null, filiais: null });
		expect(await painel.escopo(req(), { vendedor: '3,4,3', filial: '1,2' })).toEqual({ vendedores: [3, 4], filiais: [1, 2] });
		expect((await painel.escopo(req(), { vendedor: '-1' })).vendedores).toEqual([]);
	});

	test.each(['017.13', '001.18'])('com %s só o próprio departamento', async (codigo) => {
		permissoes('393.06', codigo);
		expect((await painel.escopo(req(), {})).vendedores).toEqual([7, 8]);
		expect((await painel.escopo(req(), { vendedor: '3,8' })).vendedores).toEqual([8]);
	});

	test('sem as permissões de outros vendedores só o próprio, mesmo pedindo outro', async () => {
		permissoes('721.01');
		expect((await painel.escopo(req(), { vendedor: '3' })).vendedores).toEqual([7]);
		expect((await painel.escopo(req(), { vendedor: '-1' })).vendedores).toEqual([7]);
	});

	test('empresa não liberada: 403; sem empresa escolhida, só as liberadas', async () => {
		permissoes('721.01', '017.83');
		filiais.permitidas.mockResolvedValue([2]);
		filiais.liberada.mockImplementation(async (_r, f) => f === 2);
		await expect(painel.escopo(req(), { filial: '1' })).rejects.toMatchObject({ status: 403 });
		expect((await painel.escopo(req(), {})).filiais).toEqual([2]);
	});
});

test('where: lista vazia não traz nada e null não filtra', () => {
	expect(painel.where({ vendedores: null, filiais: null }, 'v', 'f')).toEqual({});
	expect(painel.where({ vendedores: [], filiais: [] }, 'v', 'f')).toEqual({ v: [-1], f: [-1] });
	expect(painel.where({ vendedores: [3], filiais: [1] }, 'v', 'f')).toEqual({ v: [3], f: [1] });
});

describe('GET /lancamento_conta_corrente/saldo', () => {
	test('403 sem permissão, sem consultar o banco', async () => {
		permissoes();
		const res = resposta();
		await saldo(req(), res);
		expect(res.codigo).toBe(403);
		expect(res.corpo.permissao).toBe('721.01');
		expect(Lancamento.findAll).not.toHaveBeenCalled();
	});

	test('usa o vendedor e as empresas permitidas nas duas consultas', async () => {
		permissoes('721.01');
		filiais.permitidas.mockResolvedValue([2]);
		const res = resposta();
		await saldo(req({ vendedor: '-1' }), res);
		expect(res.codigo).toBe(200);
		expect(Lancamento.findAll).toHaveBeenCalledTimes(2);
		for (const [opcoes] of Lancamento.findAll.mock.calls) expect(opcoes.where).toMatchObject({ usuario_vendedor_id: [7], empresa_id: [2] });
	});
});
