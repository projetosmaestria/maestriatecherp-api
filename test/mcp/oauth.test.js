/* Conexão do assistente: quem é aceito (mcp/clientes.js), o pedido e as respostas (mcp/oauth.js). O banco é simulado. */
jest.mock('../../mcp/conexoes', () => ({ naEmpresa: jest.fn((cnpj, fn) => fn(null)), trocarCodigo: jest.fn(async () => 1), renovar: jest.fn(async () => 2), cancelar: jest.fn() }));
let mockMulti = false;
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => mockMulti }));
const express = require('express');
const request = require('supertest');
const { replacer } = require('../../utils/credenciais');
const acesso = require('../../mcp/acesso');
const clientes = require('../../mcp/clientes');
const conexoes = require('../../mcp/conexoes');
const oauth = require('../../mcp/oauth');

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const CNPJ = '11222333000181';
const pedido = (d = {}) => ({ client_id: 'https://claude.ai/oauth/cliente', redirect_uri: CLAUDE, response_type: 'code', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256', state: 'x', ...d });

function subir() {
	const app = express();
	app.set('json replacer', replacer); // o mesmo de endpoints.js, que retira os campos com nome de credencial
	app.use(express.json(), express.urlencoded({ extended: true }));
	oauth.montar(app);
	return app;
}

beforeEach(() => {
	Object.assign(process.env, { SECRET: 'segredo', MCP_URL_PUBLICA: 'https://api.exemplo.com.br/', MCP_URL_SAXWEB: 'https://sax.exemplo.com.br/web/', MCP_CLIENTE_TESTE: '' });
	mockMulti = false;
	jest.clearAllMocks();
	jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => console.error.mockRestore());

describe('assistentes aceitos', () => {
	test.each([['CLAUDE', CLAUDE], ['CLAUDE', 'https://claude.com/api/mcp/auth_callback'], ['CHATGPT', 'https://chatgpt.com/connector_platform_oauth_redirect'], ['CHATGPT', 'https://chatgpt.com/connector/oauth/abc_1']])('%s: %s', (chave, retorno) => {
		expect(clientes.doRetorno(retorno).chave).toBe(chave);
	});

	test.each(['https://claude.ai.mau.com/api/mcp/auth_callback', 'http://claude.ai/api/mcp/auth_callback', `${CLAUDE}?x=1`, `${CLAUDE}/../x`, 'https://chatgpt.com/connector/oauth/a/b', 'https://chatgpt.com/g/123', 'http://127.0.0.1:9999/cb', ''])('recusa %s', (retorno) => {
		expect(clientes.doRetorno(retorno)).toBeNull();
	});

	test('programa deste computador: só com MCP_CLIENTE_TESTE e em banco único', () => {
		process.env.MCP_CLIENTE_TESTE = 'S';
		expect(clientes.doRetorno('http://127.0.0.1:9999/cb').chave).toBe('TESTE');
		mockMulti = true;
		expect(clientes.doRetorno('http://127.0.0.1:9999/cb')).toBeNull();
	});

	test('a identificação precisa ser do mesmo assistente do retorno', () => {
		expect(clientes.identificar('https://claude.ai/oauth/x', CLAUDE).chave).toBe('CLAUDE');
		expect(clientes.identificar('https://chatgpt.com/x', CLAUDE)).toBeNull();
		expect(clientes.identificar('https://mau.com/x', CLAUDE)).toBeNull();
		expect(clientes.identificar(acesso.emitirCliente([CLAUDE]), CLAUDE).chave).toBe('CLAUDE');
		expect(clientes.identificar(acesso.emitirCliente(['https://claude.com/api/mcp/auth_callback']), CLAUDE)).toBeNull();
	});
});

describe('pedido de autorização', () => {
	test('certo', () => expect(oauth.lerPedido(pedido({ resource: 'https://api.exemplo.com.br/mcp' }))).toMatchObject({ assistente: { chave: 'CLAUDE' }, retorno: CLAUDE, estado: 'x' }));
	test('retorno desconhecido nunca recebe resposta', () => expect(Object.keys(oauth.lerPedido(pedido({ redirect_uri: 'https://mau.com/' })))).toEqual(['erro']));
	test.each([[{ code_challenge_method: 'plain' }, 'invalid_request'], [{ code_challenge: '' }, 'invalid_request'], [{ response_type: 'token' }, 'unsupported_response_type'], [{ resource: 'https://outro.com/mcp' }, 'invalid_target']])('%j volta com %s', (d, erro) => {
		const u = new URL(oauth.lerPedido(pedido(d)).recusa);
		expect(u.origin + u.pathname).toBe(CLAUDE);
		expect(Object.fromEntries(u.searchParams)).toEqual({ error: erro, state: 'x', iss: 'https://api.exemplo.com.br' });
	});
});

describe('rotas', () => {
	test('metadados completos, mesmo com o filtro de credenciais das respostas', async () => {
		const { body } = await request(subir()).get('/.well-known/oauth-authorization-server');
		expect(body).toMatchObject({ authorization_endpoint: 'https://sax.exemplo.com.br/web/assistente/autorizar', token_endpoint: 'https://api.exemplo.com.br/mcp/oauth/token', token_endpoint_auth_methods_supported: ['none'], code_challenge_methods_supported: ['S256'] });
	});

	test('troca o código e renova', async () => {
		const app = subir();
		const enviar = (d) => request(app).post('/mcp/oauth/token').type('form').send(d);
		let r = await enviar({ grant_type: 'authorization_code', code: acesso.emitirCodigo({ id: 5, cnpj: CNPJ }), redirect_uri: CLAUDE, client_id: 'c', code_verifier: 'v' });
		expect(r.status).toBe(200);
		expect(r.headers['cache-control']).toBe('no-store');
		expect(acesso.lerConexao(r.body.access_token)).toMatchObject({ id: 5, cnpj: CNPJ });
		expect(conexoes.naEmpresa.mock.calls[0][0]).toBe(CNPJ);
		r = await enviar({ grant_type: 'refresh_token', refresh_token: r.body.refresh_token, client_id: 'c' });
		expect(conexoes.renovar).toHaveBeenCalledWith({ id: 5, n: 1, clienteId: 'c' });
		expect(acesso.lerRenovacao(r.body.refresh_token).n).toBe(2);
	});

	test('recusas da troca', async () => {
		const app = subir();
		const erro = async (d) => { const r = await request(app).post('/mcp/oauth/token').type('form').send(d); return [r.status, r.body.error]; };
		expect(await erro({ grant_type: 'password' })).toEqual([400, 'unsupported_grant_type']);
		expect(await erro({ grant_type: 'authorization_code', code: acesso.emitirConexao({ id: 5 }) })).toEqual([400, 'invalid_grant']);
		expect(await erro({ grant_type: 'refresh_token', refresh_token: 'x', resource: 'https://outro.com' })).toEqual([400, 'invalid_target']);
		conexoes.trocarCodigo.mockRejectedValueOnce(new Error('senha do banco'));
		const r = await request(app).post('/mcp/oauth/token').type('form').send({ grant_type: 'authorization_code', code: acesso.emitirCodigo({ id: 5 }) });
		expect(r.status).toBe(500);
		expect(r.text).not.toContain('senha do banco');
	});

	test('registro só de endereços aceitos', async () => {
		const app = subir();
		const registrar = (redirect_uris) => request(app).post('/mcp/oauth/registrar').send({ redirect_uris });
		expect((await registrar([CLAUDE, 'https://mau.com/'])).status).toBe(400);
		const r = await registrar([CLAUDE]);
		expect(r).toMatchObject({ status: 201, body: { client_name: 'Claude', token_endpoint_auth_method: 'none' } });
		expect(clientes.identificar(r.body.client_id, CLAUDE).chave).toBe('CLAUDE');
	});

	test('desconexão pelo assistente; token desconhecido também responde 200', async () => {
		const app = subir();
		await request(app).post('/mcp/oauth/cancelar').type('form').send({ token: acesso.emitirRenovacao({ id: 5 }, 1) }).expect(200);
		expect(conexoes.cancelar).toHaveBeenCalledWith(5, { motivo: 'PELO_ASSISTENTE' });
		await request(app).post('/mcp/oauth/cancelar').type('form').send({ token: 'x' }).expect(200);
		expect(conexoes.cancelar).toHaveBeenCalledTimes(1);
	});
});
