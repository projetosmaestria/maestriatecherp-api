/* Assistentes conectados (controllers/parametro/assistentes.js): quem vê, cancela e autoriza. Sem banco. */
jest.mock('../../databases/sq_publico', () => ({ define: jest.fn(() => ({})), query: jest.fn(async () => []) }));
jest.mock('../../services/parametro/assistentes', () => ({ listar: jest.fn(async () => ({ total: 0, data: [] })), porIds: jest.fn(), consultas: jest.fn(async () => ({ total: 0, data: [] })) }));
jest.mock('../../mcp/conexoes', () => ({ MSG: jest.requireActual('../../mcp/conexoes').MSG, NO_PRAZO: '1', semBanco: (e) => e.errno === 1146, impedimento: jest.fn(async () => null), autorizar: jest.fn(async () => 9), cancelar: jest.fn(async () => 1) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), ipDaRequisicao: () => '10.0.0.9' }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false }));

const helper = require('../../utils/helper.util');
const auditoria = require('../../utils/auditoria');
const servico = require('../../services/parametro/assistentes');
const conexoes = require('../../mcp/conexoes');
const acesso = require('../../mcp/acesso');
const c = require('../../controllers/parametro/assistentes');

const RETORNO = 'https://claude.ai/api/mcp/auth_callback';
const pedido = { client_id: 'https://claude.ai/x', redirect_uri: RETORNO, response_type: 'code', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256', state: 's' };
let liberadas;

async function chamar(acao, dados = {}) {
	const req = { userId: 7, query: {}, params: {}, body: {}, headers: {}, ...dados };
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(corpo) { this.corpo = corpo; return this; } };
	await c[acao](req, res);
	return { status: res.statusCode, corpo: res.corpo };
}

beforeEach(() => {
	jest.clearAllMocks();
	Object.assign(process.env, { SECRET: 'segredo', MCP_LIGADO: 'S', MCP_URL_PUBLICA: 'https://api.exemplo.com.br', MCP_URL_SAXWEB: 'https://sax.exemplo.com.br' });
	liberadas = ['1073.01'];
	helper.verificarPermissao.mockImplementation(async (codigo) => liberadas.includes(codigo));
	servico.porIds.mockResolvedValue([{ id: 1, colaborador_id: 7, colaborador: 'Ana', assistente_nome: 'Claude', validade: '2027-01-01 10:00:00' }]);
	jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => { delete process.env.MCP_LIGADO; });

test.each(['index', 'filtros', 'consultas', 'cancelar'])('%s: 403 sem 1073.01 nem 1073.03', async (acao) => {
	liberadas = [];
	const r = await chamar(acao, { params: { id: '1' }, body: { ids: [1] } });
	expect(r).toMatchObject({ status: 403, corpo: { permissao: '1073.01' } });
	expect(conexoes.cancelar).not.toHaveBeenCalled();
});

test('com a 1073.01, só as próprias; com a 1073.03, as de todos', async () => {
	await chamar('index');
	expect(servico.listar.mock.calls[0][2]).toEqual({ todos: false, colaborador: 7 });
	liberadas = ['1073.03'];
	await chamar('index');
	expect(servico.listar.mock.calls[1][2]).toEqual({ todos: true, colaborador: 7 });
});

test('cancelar: conexão de outro colaborador responde 404 e nada é cancelado', async () => {
	expect((await chamar('cancelar', { body: { ids: [1, 2] } })).status).toBe(404);
	expect(conexoes.cancelar).not.toHaveBeenCalled();
});

test('cancelar grava o motivo e o log; a que já não estava ativa fica fora', async () => {
	servico.porIds.mockResolvedValue([{ id: 1, colaborador_id: 7 }, { id: 2, colaborador_id: 8 }, { id: 3, colaborador_id: 8 }]);
	conexoes.cancelar.mockResolvedValueOnce(1).mockResolvedValueOnce(1).mockResolvedValueOnce(0);
	const r = await chamar('cancelar', { body: { ids: [1, 2, 3] } });
	expect(r.corpo.canceladas).toEqual([1, 2]);
	expect(conexoes.cancelar.mock.calls.map((x) => x[1].motivo)).toEqual(['PELO_USUARIO', 'POR_OUTRO_USUARIO', 'POR_OUTRO_USUARIO']);
	expect(auditoria.registrar).toHaveBeenCalledTimes(2);
});

test('autorizar grava a conexão e devolve o código no endereço do assistente', async () => {
	const { status, corpo } = await chamar('autorizacao', { body: { pedido, autorizar: 'S' } });
	const u = new URL(corpo.retorno);
	expect(status).toBe(200);
	expect(u.origin + u.pathname).toBe(RETORNO);
	expect(acesso.lerCodigo(u.searchParams.get('code')).id).toBe(9);
	expect(conexoes.autorizar.mock.calls[0][0]).toMatchObject({ colaborador: 7, assistente: 'CLAUDE', ip: '10.0.0.9' });
	expect(auditoria.registrar.mock.calls[0][1]).toMatchObject({ acao: 'I', registroId: 9 });
});

test('recusar volta com access_denied, sem gravar', async () => {
	expect((await chamar('autorizacao', { body: { pedido, autorizar: 'N' } })).corpo.retorno).toContain('error=access_denied');
	expect(conexoes.autorizar).not.toHaveBeenCalled();
});

test.each([['Acesso restrito', { restrito: true }, null], ['Acessar como', { acessadoPor: { codigo: 1 } }, null], ['sem permissão ou empresa desligada', {}, 'motivo']])('%s não autoriza: 403', async (_, dados, motivo) => {
	conexoes.impedimento.mockResolvedValueOnce(motivo);
	expect((await chamar('autorizacao', { ...dados, body: { pedido, autorizar: 'S' } })).status).toBe(403);
	expect(conexoes.autorizar).not.toHaveBeenCalled();
	conexoes.impedimento.mockReset().mockResolvedValue(null);
});

test('programa desconhecido: 422; servidor desligado ou base sem o script: 409', async () => {
	expect((await chamar('pedido', { body: { pedido: { ...pedido, redirect_uri: 'https://mau.com' } } })).status).toBe(422);
	conexoes.impedimento.mockRejectedValueOnce(Object.assign(new Error('x'), { errno: 1146 }));
	expect((await chamar('pedido', { body: { pedido } })).status).toBe(409);
	process.env.MCP_LIGADO = '';
	expect((await chamar('pedido', { body: { pedido } })).status).toBe(409);
});

describe('empresa com servidor próprio (pela API central)', () => {
	const corpo = (d = {}) => ({ pedido: { ...pedido, client_id: 'identificacao-da-central', resource: 'https://central.exemplo.com.br/mcp' }, central: true, cnpj: '11.222.333/0001-81', autorizar: 'S', ...d });
	beforeEach(() => { delete process.env.MCP_LIGADO; });

	test('autoriza sem o MCP ligado aqui e devolve só o código, com o CNPJ', async () => {
		expect((await chamar('pedido', { body: corpo() })).corpo).toMatchObject({ assistente: { nome: 'Claude' }, impedimento: null });
		const r = await chamar('autorizacao', { body: corpo() });
		expect(Object.keys(r.corpo)).toEqual(['codigo']);
		expect(acesso.lerCodigo(r.corpo.codigo)).toMatchObject({ id: 9, cnpj: '11222333000181' });
		expect(auditoria.registrar).toHaveBeenCalledTimes(1);
	});

	test('sem permissão, sem CNPJ ou com outro programa: nada é gravado', async () => {
		conexoes.impedimento.mockResolvedValueOnce('motivo');
		expect((await chamar('autorizacao', { body: corpo() })).status).toBe(403);
		expect((await chamar('autorizacao', { body: corpo(), restrito: true })).status).toBe(403);
		expect((await chamar('autorizacao', { body: corpo({ cnpj: '' }) })).status).toBe(422);
		expect((await chamar('autorizacao', { body: corpo({ pedido: { ...pedido, redirect_uri: 'https://mau.com' } }) })).status).toBe(422);
		expect((await chamar('autorizacao', { body: corpo({ pedido: { ...pedido, code_challenge_method: 'plain' } }) })).status).toBe(422);
		expect(conexoes.autorizar).not.toHaveBeenCalled();
	});
});
