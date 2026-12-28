/* Acessos do assistente de IA (mcp/acesso.js), lista de rotas (mcp/rotas.js) e a conferência no verificarjwt. Sem banco. */
jest.mock('../../databases/sq_publico', () => ({ define: jest.fn(() => new Proxy({}, { get: () => jest.fn() })), query: jest.fn(async () => []) }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/permissoes', () => ({ findAll: jest.fn(), findOne: jest.fn() }));
jest.mock('../../models/vendas/permissoes_item', () => ({}));
jest.mock('../../services/geral/api_sax', () => ({ token: jest.fn(async () => ({ get: () => 1 })) }));
jest.mock('../../services/geral/token_integracao', () => ({ disponivel: jest.fn(async () => false), ErroToken: class extends Error {} }));
jest.mock('../../services/geral/acesso_contador', () => ({ INTERNO: { contador: false }, ler: jest.fn(), vencido: () => false, MSG_ROTA: 'rota' }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
let mockMulti = false;
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => mockMulti }));

const jwt = require('jsonwebtoken');
const Colaborador = require('../../models/vendas/colaborador');
const helper = require('../../utils/helper.util');
const contador = require('../../services/geral/acesso_contador');
const verificarjwt = require('../../middlewares/verificarjwt');
const acesso = require('../../mcp/acesso');
const { ROTAS, permissaoDaRota } = require('../../mcp/rotas');

const colaborador = (d) => ({ get: (c) => ({ ativo: 'S', acesso: 'S', bloqueado: 'N', supervisor: 'N', tipo: 'V', ...d })[c] });

function chamar(token, metodo, url) {
	const req = { method: metodo, originalUrl: url, headers: { 'token-api-sax': 'x', 'x-access-token': token }, ip: '1', emit: jest.fn() };
	const res = { statusCode: 200, headersSent: false, set: jest.fn() };
	return new Promise((fim) => {
		res.status = (s) => { res.statusCode = s; return res; };
		res.json = (corpo) => fim({ status: res.statusCode, corpo, passou: false });
		verificarjwt(req, res, () => fim({ status: 200, req, passou: true }));
	});
}

beforeEach(() => {
	process.env.SECRET = 'segredo';
	mockMulti = false;
	helper.verificarPermissao.mockReset().mockResolvedValue(true);
	Colaborador.findOne.mockReset().mockResolvedValue(colaborador());
	contador.ler.mockReset().mockResolvedValue({ contador: false });
	jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('token da conexão', () => {
	test('leva só a conexão e o CNPJ', () => {
		const c = acesso.lerConexao(acesso.emitirConexao({ id: 7, cnpj: '11222333000181', prefixo: 'x', ip: '10.0.0.1' }));
		expect(c).toMatchObject({ id: 7, cnpj: '11222333000181' });
		expect(c).not.toHaveProperty('prefixo');
	});

	test('não abre o resto da API', async () => {
		const r = await chamar(acesso.emitirConexao({ id: 7 }), 'GET', '/cliente/');
		expect(r).toMatchObject({ passou: false, status: 401 });
	});

	test.each([
		['login do MaestriaTech', () => jwt.sign({ codigo: 7 }, 'segredo')],
		['acesso interno', () => acesso.emitirInterno({ codigo: 7 })],
		['vencido', () => acesso.emitirConexao({ id: 7 }, -10)],
		['código da autorização', () => acesso.emitirCodigo({ id: 7 })],
		['renovação', () => acesso.emitirRenovacao({ id: 7 }, 1)],
		['identificação do assistente', () => acesso.emitirCliente(['https://claude.ai/api/mcp/auth_callback'])],
		['vazio', () => undefined],
	])('recusa %s como conexão', (_, token) => {
		expect(() => acesso.lerConexao(token())).toThrow(acesso.ErroConexao);
	});

	test('com várias empresas, exige a empresa', () => {
		const semEmpresa = acesso.emitirConexao({ id: 7 });
		mockMulti = true;
		expect(() => acesso.lerConexao(semEmpresa)).toThrow(acesso.ErroConexao);
		expect(() => acesso.emitirInterno({ codigo: 7 })).toThrow(acesso.ErroConexao);
	});
});

describe('lista de rotas', () => {
	test('só consultas, com a permissão da tela', () => {
		expect(permissaoDaRota('GET', '/cliente/?texto=a')).toEqual({ permitido: true, codigos: ['001.01'] });
		expect(permissaoDaRota('GET', '/contas_pagar/12/resumo')).toEqual({ permitido: true, codigos: ['115.01'] });
	});

	test.each([['POST', '/cliente'], ['PUT', '/cliente/1'], ['DELETE', '/fornecedor/1'], ['GET', '/cliente/1'], ['GET', '/colaborador'], ['GET', '/empresa/1/integracoes'],
		['GET', '/cliente/1/resumo/x'], ['GET', '/cliente/../colaborador'], ['PUT', '/notificacao/1/lida'], ['GET', '/notificacao/1']])('recusa %s %s', (metodo, caminho) => {
		expect(permissaoDaRota(metodo, caminho).permitido).toBe(false);
	});

	test('só os avisos do próprio usuário dispensam permissão', () => {
		expect(ROTAS.filter((r) => !r.codigos.length).map((r) => r.caminho)).toEqual(['/notificacao']);
	});
});

describe('verificarjwt com o acesso interno', () => {
	const interno = () => acesso.emitirInterno({ codigo: 7 });

	test('com a permissão, segue como o usuário', async () => {
		const r = await chamar(interno(), 'GET', '/cliente/?limit=1');
		expect(r.passou).toBe(true);
		expect(r.req).toMatchObject({ userId: 7, supervisor: 'N', restrito: false });
	});

	test('sem a permissão, 403 com o caminho', async () => {
		helper.verificarPermissao.mockResolvedValue(false);
		const r = await chamar(interno(), 'GET', '/cliente/');
		expect(r).toMatchObject({ passou: false, status: 403, corpo: { codigo: 'sem_permissao', permissao: '001.01' } });
		expect(r.corpo.message).toContain('Permissões de acesso');
	});

	test('rota fora da lista ou gravação: 403, mesmo de supervisor', async () => {
		Colaborador.findOne.mockResolvedValue(colaborador({ supervisor: 'S' }));
		for (const [m, u] of [['GET', '/colaborador'], ['POST', '/cliente'], ['DELETE', '/cliente/1']]) {
			expect(await chamar(interno(), m, u)).toMatchObject({ passou: false, status: 403, corpo: { codigo: 'rota_nao_liberada' } });
		}
	});

	test('usuário bloqueado: 401', async () => {
		Colaborador.findOne.mockResolvedValue(colaborador({ bloqueado: 'S' }));
		expect(await chamar(interno(), 'GET', '/cliente')).toMatchObject({ passou: false, status: 401 });
	});

	test('login comum continua sem passar pela lista', async () => {
		expect((await chamar(jwt.sign({ codigo: 7 }, 'segredo'), 'GET', '/colaborador')).passou).toBe(true);
	});
});
