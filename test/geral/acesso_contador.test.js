/*
 * Acesso do contador (docs/contador/01_decisoes.md): services/geral/acesso_contador.js, utils/contador_rotas.js e a
 * conferência em middlewares/verificarjwt.js. Sem banco.
 */
const mockLinhas = {};
let mockErro = null;
jest.mock('../../databases/sq_publico', () => ({
	define: jest.fn(() => new Proxy({}, { get: () => jest.fn() })),
	query: jest.fn(async (sql, { replacements } = {}) => {
		if (mockErro) throw mockErro;
		const c = mockLinhas[replacements.codigo];
		return c ? [c] : [];
	}),
}));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/permissoes', () => ({ findAll: jest.fn(), findOne: jest.fn() }));
jest.mock('../../models/vendas/permissoes_item', () => ({}));
jest.mock('../../services/geral/api_sax', () => ({ token: jest.fn(async () => ({ get: () => 1 })) }));
jest.mock('../../services/geral/token_integracao', () => ({ disponivel: jest.fn(async () => false), ErroToken: class extends Error {} }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false, prefixo: () => 'teste', banco: (s) => `teste_${s}`, porEmpresa: (f) => { const v = f(); return () => v; } }));

const jwt = require('jsonwebtoken');
const Colaborador = require('../../models/vendas/colaborador');
const helper = require('../../utils/helper.util');
const publico = require('../../databases/sq_publico');
const acesso = require('../../services/geral/acesso_contador');
const { permissaoDaRota, ROTAS } = require('../../utils/contador_rotas');
const verificarjwt = require('../../middlewares/verificarjwt');

const colab = (d) => ({ get: (c) => ({ ativo: 'S', acesso: 'S', bloqueado: 'N', supervisor: 'N', tipo: 'V', ...d })[c] });

async function chamar(codigo, metodo, url, dados = {}) {
	const req = { method: metodo, originalUrl: url, headers: { 'token-api-sax': 'x', 'x-access-token': jwt.sign({ codigo, ...dados }, 'segredo') }, ip: '1', emit: jest.fn() };
	const res = { statusCode: 200, headersSent: false, set: jest.fn() };
	return new Promise((fim) => {
		res.status = (s) => { res.statusCode = s; return res; };
		res.json = (corpo) => fim({ status: res.statusCode, corpo, req, passou: false });
		verificarjwt(req, res, () => fim({ status: 200, req, passou: true }));
	});
}

beforeEach(() => {
	process.env.SECRET = 'segredo';
	mockErro = null;
	for (const k of Object.keys(mockLinhas)) { delete mockLinhas[k]; }
	for (let i = 1; i < 30; i++) acesso.esquecer(i);
	helper.verificarPermissao.mockReset().mockResolvedValue(true);
	Colaborador.findOne.mockReset().mockResolvedValue(colab());
	jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

describe('lista de rotas', () => {
	test.each([
		['GET', '/regra_icms/12', ['034.01']], ['PUT', '/regra_icms/12', ['034.03']], ['DELETE', '/regra_icms/1', ['034.04']],
		['GET', '/contabil_sped_fiscal/3/arquivo', ['383.01']], ['POST', '/contabil_sped_fiscal/gerar', ['383.03']],
		['POST', '/exportacao_lote/exportar', ['368.01']], ['GET', '/pacote_xml', ['368.01']], ['POST', '/pacote_xml/gerar', ['368.01']], ['POST', '/contabil_historico', ['164.02']],
		['GET', '/contabil_livro_fiscal/entradas?ano=2026', ['067.01', '069.01', '097.01']],
		['GET', '/empresa/MQ==', []], ['GET', '/auth', []], ['GET', '/auth/acesso', []], ['GET', '/marca/', []], ['GET', '/integracoes/ativas', []],
		['POST', '/regra_imposto/PIS_COFINS/simular', []], ['GET', '/regra_imposto/PIS_COFINS/alteracoes', []], ['GET', '/contas_pagar', ['115.01']], ['GET', '/cliente/5', ['001.01']],
	])('%s %s pede %j', (m, u, codigos) => expect(permissaoDaRota(m, u)).toEqual({ permitido: true, codigos }));

	test.each([
		['POST', '/exportacao_lote/email'], ['POST', '/EXPORTACAO_LOTE/Email'], ['POST', '/exportacao_lote//email/'], ['POST', '/exportacao_lote/%65mail'],
		['GET', '/regra_icms/../cliente'], ['GET', '/regra_icms/%2e%2e/dre'], ['GET', '/%E0%A4%A'],
		['GET', '/integracoes'], ['GET', '/colaborador'], ['GET', '/colaborador/1/permissoes'], ['PUT', '/colaborador/2/acesso_contador'],
		['GET', '/empresa/1/integracao_bbpay'], ['PUT', '/empresa/1'], ['POST', '/auth/acessar_como'], ['POST', '/auth/alt_senha'],
		['GET', '/novidade'], ['GET', '/dre'], ['GET', '/tipo_pedido'], ['POST', '/marca'], ['GET', '/regra_icms_outra'], ['GET', '/'],
	])('%s %s é recusada', (m, u) => expect(permissaoDaRota(m, u).permitido).toBe(false));

	test('todo caminho da lista existe em endpoints.js', () => {
		const fonte = require('fs').readFileSync(require.resolve('../../endpoints'), 'utf8');
		const raizes = [...new Set(ROTAS.map(([c]) => c.replace('$', '').split('/')[1]))];
		expect(raizes.filter((r) => !fonte.includes(`app.use('/${r}'`))).toEqual([]);
	});
});

describe('prazo', () => {
	test('o último dia ainda vale', () => {
		const a = { contador: true, valido_ate: '2027-01-10' };
		expect(acesso.vencido(a, new Date('2027-01-11T02:59:00Z'))).toBe(false);
		expect(acesso.vencido(a, new Date('2027-01-11T03:01:00Z'))).toBe(true);
		expect(acesso.vencido({ contador: true, valido_ate: null })).toBe(false);
		expect(acesso.vencido({ contador: false, valido_ate: '2020-01-01' })).toBe(false);
	});
	test('data informada', () => {
		expect(acesso.dataInformada('')).toBeNull();
		expect(acesso.dataInformada('2027-02-28')).toBe('2027-02-28');
		expect(acesso.dataInformada('2027-02-30')).toBeUndefined();
		expect(acesso.dataInformada('28/02/2027')).toBeUndefined();
	});
});

describe('selo da listagem', () => {
	test('devolve só os contadores; base sem a coluna devolve vazio', async () => {
		publico.query.mockResolvedValueOnce([{ codigo: 4 }]);
		expect([...(await acesso.contadores([3, 4]))]).toEqual([4]);
		mockErro = new Error("Unknown column 'TIPO_ACESSO' in 'where clause'");
		expect((await acesso.contadores([3, 4])).size).toBe(0);
		mockErro = new Error('ETIMEDOUT');
		await expect(acesso.contadores([3])).rejects.toThrow('ETIMEDOUT');
	});
});

describe('verificarjwt', () => {
	test('usuário interno segue como antes, inclusive nas rotas fora da lista', async () => {
		mockLinhas[1] = { tipo_acesso: 'INTERNO', valido_ate: null };
		Colaborador.findOne.mockResolvedValue(colab({ supervisor: 'S' }));
		const r = await chamar(1, 'GET', '/dre');
		expect(r.passou).toBe(true);
		expect(r.req.supervisor).toBe('S');
		expect(helper.verificarPermissao).not.toHaveBeenCalled();
	});
	test('contador: rota liberada com a permissão passa; sem ela, 403', async () => {
		mockLinhas[2] = { tipo_acesso: 'CONTADOR', valido_ate: null };
		expect((await chamar(2, 'GET', '/regra_icms')).passou).toBe(true);
		helper.verificarPermissao.mockResolvedValue(false);
		expect(await chamar(2, 'GET', '/regra_icms')).toMatchObject({ status: 403, corpo: { codigo: 'sem_permissao', permissao: '034.01' } });
	});
	test('contador: rota fora da lista é recusada mesmo com todas as permissões', async () => {
		mockLinhas[3] = { tipo_acesso: 'CONTADOR', valido_ate: null };
		expect(await chamar(3, 'GET', '/dre')).toMatchObject({ status: 403, corpo: { codigo: 'rota_nao_liberada' } });
	});
	test('contador nunca é supervisor, mesmo marcado no cadastro', async () => {
		mockLinhas[4] = { tipo_acesso: 'CONTADOR', valido_ate: null };
		Colaborador.findOne.mockResolvedValue(colab({ supervisor: 'S' }));
		expect((await chamar(4, 'GET', '/auth/acesso')).req.supervisor).toBe('N');
	});
	test('prazo vencido encerra a sessão', async () => {
		mockLinhas[5] = { tipo_acesso: 'CONTADOR', valido_ate: '2020-01-01' };
		expect(await chamar(5, 'GET', '/auth/acesso')).toMatchObject({ status: 401, corpo: { codigo: 'sessao_expirada', message: acesso.MSG_VENCIDO } });
	});
	test('quem acessa como o contador fica com os limites dele', async () => {
		mockLinhas[6] = { tipo_acesso: 'CONTADOR', valido_ate: null };
		expect((await chamar(6, 'GET', '/dre', { restrito: true, acessado_por: { codigo: 1, restrito: true } })).status).toBe(403);
	});
	test('falha ao ler o tipo de acesso não libera', async () => {
		mockErro = new Error('ETIMEDOUT');
		const r = await chamar(7, 'GET', '/dre');
		expect(r.passou).toBe(false);
		expect(r.status).toBeGreaterThanOrEqual(500);
	});
	test('base sem as colunas: ninguém é contador e a consulta não se repete', async () => {
		mockErro = new Error("Unknown column 'TIPO_ACESSO' in 'field list'");
		publico.query.mockClear();
		expect((await chamar(8, 'GET', '/dre')).passou).toBe(true);
		expect((await chamar(9, 'GET', '/dre')).passou).toBe(true);
		expect(publico.query).toHaveBeenCalledTimes(1);
	});
});
