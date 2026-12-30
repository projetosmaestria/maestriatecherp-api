/*
 * Empresa com servidor próprio: a API central (mcp/central.js) repassa para a do cliente (mcp/remoto.js). As duas sobem em
 * portas próprias; o banco e a consulta à API são simulados.
 */
const CNPJ = '11222333000181';
let mockUrlCliente = null;
let mockErroEmpresa = null;
jest.mock('../../services/geral/empresa_cnpj', () => ({
	localizar: jest.fn(async (cnpj) => { if (mockErroEmpresa) throw mockErroEmpresa; return { cnpj, prefixo: 'cli', ip: '10.0.0.1', tokenApi: 'app-1', urlApi: mockUrlCliente }; }),
}));
jest.mock('../../mcp/cliente_api', () => ({ ...jest.requireActual('../../mcp/cliente_api'), consultar: jest.fn() }));
jest.mock('../../mcp/conexoes', () => {
	const { ErroConexao } = require('../../mcp/acesso');
	return {
		MSG: jest.requireActual('../../mcp/conexoes').MSG,
		naEmpresa: jest.fn((cnpj, fn) => fn({ cnpj, prefixo: 'cli', ip: '10.0.0.1' })), registrar: jest.fn(), cancelar: jest.fn(), trocarCodigo: jest.fn(async () => 1), renovar: jest.fn(async () => 2),
		conferir: jest.fn(async (id) => { if (id === 13) throw new ErroConexao('Esta conexão foi cancelada ou venceu.'); return { id, codigo: 7, assistente: 'CLAUDE' }; }),
	};
});
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => true }));
const http = require('http');
const express = require('express');
const request = require('supertest');
const { replacer } = require('../../utils/credenciais');
const mcp = require('../../mcp');
const acesso = require('../../mcp/acesso');
const api = require('../../mcp/cliente_api');
const conexoes = require('../../mcp/conexoes');
const { MSG } = require('../../mcp/central');

const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';
const pedido = (d = {}) => ({ client_id: 'https://claude.ai/oauth/cliente', redirect_uri: CLAUDE, response_type: 'code', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256', state: 'x', ...d });
const abertos = [];
const escutar = (app) => new Promise((resolve) => { const s = http.createServer(app).listen(0, '127.0.0.1', () => { abertos.push(s); resolve(`http://127.0.0.1:${s.address().port}`); }); });
let central;
let recebidos;

function montar(ligado) {
	process.env.MCP_LIGADO = ligado;
	const app = express();
	app.set('json replacer', replacer);
	app.use(express.json(), express.urlencoded({ extended: true }));
	if (!ligado) app.use((req, res, next) => { recebidos.push({ url: req.url, headers: req.headers, body: req.body }); next(); });
	mcp.montar(app);
	return app;
}
const trocar = (d) => request(central).post('/mcp/oauth/token').type('form').send(d);
const conectar = async (id = 5) => (await trocar({ grant_type: 'authorization_code', code: acesso.emitirCodigo({ id, cnpj: CNPJ }), redirect_uri: CLAUDE, client_id: 'c', code_verifier: 'v' })).body;
const enviar = (token, method = 'tools/list', params = {}) => request(central).post('/mcp').set('accept', 'application/json, text/event-stream').set('authorization', `Bearer ${token}`).send({ jsonrpc: '2.0', id: 1, method, params });
const ler = (r) => JSON.parse(r.headers['content-type'].includes('event-stream') ? r.text.split('\n').find((l) => l.startsWith('data: {')).slice(6) : r.text).result;

beforeEach(async () => {
	Object.assign(process.env, { SECRET: 'segredo', MCP_URL_PUBLICA: 'https://api.exemplo.com.br', MCP_URL_SAXWEB: 'https://sax.exemplo.com.br/web' });
	jest.clearAllMocks();
	recebidos = [];
	mockErroEmpresa = null;
	// O cliente não tem nenhuma variável do MCP
	mockUrlCliente = `${await escutar(montar(''))}/`;
	central = montar('S');
	jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { console.error.mockRestore(); delete process.env.MCP_LIGADO; abertos.splice(0).forEach((s) => { s.closeAllConnections(); s.close(); }); });

test('troca o código, consulta e renova pela API do cliente', async () => {
	const t = await conectar();
	expect(recebidos[0]).toMatchObject({ url: '/mcp/remoto/token', body: { grant_type: 'authorization_code', redirect_uri: CLAUDE, client_id: 'c', code_verifier: 'v' } });
	expect(conexoes.naEmpresa.mock.calls[0]).toMatchObject([CNPJ, expect.any(Function), { remoto: true }]);
	// O assistente recebe o acesso da central, que não é o do cliente
	expect(() => acesso.lerConexao(t.access_token)).toThrow();
	expect(acesso.lerRemota('conexao', t.access_token).cnpj).toBe(CNPJ);

	expect(ler(await enviar(t.access_token)).tools).toHaveLength(14);
	api.consultar.mockResolvedValue({ total: 1, data: [{ codigo: 3, nome: 'Loja' }] });
	const r = ler(await enviar(t.access_token, 'tools/call', { name: 'buscar_clientes', arguments: { texto: 'loja' } }));
	expect(JSON.parse(r.content[0].text)).toMatchObject({ total: 1, registros: [{ codigo: 3, nome: 'Loja' }] });
	expect(api.consultar.mock.calls[0][0]).toMatchObject({ codigo: 7, conexao: 5, tokenApi: 'app-1', empresa: { cnpj: CNPJ } });
	expect(recebidos.at(-1).url).toBe('/mcp/remoto');

	const n = await trocar({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: 'c' });
	expect(n.status).toBe(200);
	expect(conexoes.renovar).toHaveBeenCalledWith({ id: 5, n: 1, clienteId: 'c' });
	await request(central).post('/mcp/oauth/cancelar').type('form').send({ token: n.body.refresh_token }).expect(200);
	expect(conexoes.cancelar).toHaveBeenCalledWith(5, { motivo: 'PELO_ASSISTENTE' });
});

test('conexão cancelada no cliente: 401 com o desafio da central', async () => {
	const t = await conectar(13);
	const r = await enviar(t.access_token);
	expect(r).toMatchObject({ status: 401, body: { message: 'Esta conexão foi cancelada ou venceu.' } });
	expect(r.headers['www-authenticate']).toContain('https://api.exemplo.com.br/.well-known/oauth-protected-resource/mcp');
});

test('acesso alterado não é repassado; o do cliente não vale na central, nem o da central no cliente', async () => {
	const t = await conectar();
	recebidos = [];
	const [a, , c] = t.access_token.split('.');
	const falso = [a, Buffer.from(JSON.stringify({ tipo: 'remota_conexao', aud: 'saxweb-mcp', cnpj: CNPJ, token: 'x' })).toString('base64url'), c].join('.');
	expect((await enviar(falso)).status).toBe(401);
	expect(recebidos).toHaveLength(0);
	const noCliente = await fetch(`${mockUrlCliente}mcp/remoto`, { method: 'POST', headers: { authorization: `Bearer ${t.access_token}`, 'content-type': 'application/json' }, body: '{}' });
	expect(noCliente.status).toBe(401);
	expect((await fetch(`${mockUrlCliente}mcp`, { method: 'POST' })).status).toBe(404);
});

test('código recusado pelo cliente: invalid_grant com o motivo', async () => {
	conexoes.trocarCodigo.mockRejectedValueOnce(new acesso.ErroConexao('Você não tem a permissão 1073.01'));
	const r = await trocar({ grant_type: 'authorization_code', code: acesso.emitirCodigo({ id: 5, cnpj: CNPJ }), client_id: 'c' });
	expect(r).toMatchObject({ status: 400, body: { error: 'invalid_grant', error_description: 'Você não tem a permissão 1073.01' } });
	mockErroEmpresa = Object.assign(new Error('Empresa não encontrada.'), { status: 404 });
	expect((await trocar({ grant_type: 'authorization_code', code: acesso.emitirCodigo({ id: 5, cnpj: CNPJ }) })).status).toBe(400);
});

test('servidor do cliente desligado: a ferramenta responde o motivo e a renovação pode ser repetida', async () => {
	const t = await conectar();
	mockUrlCliente = 'http://127.0.0.1:1';
	expect(ler(await enviar(t.access_token, 'tools/call', { name: 'buscar_clientes', arguments: {} }))).toMatchObject({ isError: true, content: [{ text: MSG.FORA }] });
	expect((await enviar(t.access_token)).status).toBe(503);
	expect((await trocar({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: 'c' })).status).toBe(503);
});

test('empresa que deixou o servidor próprio: conecta de novo', async () => {
	const t = await conectar();
	mockUrlCliente = null;
	expect(await enviar(t.access_token)).toMatchObject({ status: 401, body: { message: conexoes.MSG.SERVIDOR_PROPRIO } });
	expect((await trocar({ grant_type: 'refresh_token', refresh_token: t.refresh_token })).status).toBe(400);
});

describe('tela de autorização', () => {
	const chamar = (rota, corpo) => request(central).post(`/mcp/central/${rota}`).send(corpo);

	test('pedido e situação: cliente pronto, desatualizado, desligado e com o túnel fechado', async () => {
		expect((await chamar('pedido', { pedido: pedido(), cnpj: CNPJ })).body).toEqual({ falha: null });
		expect((await chamar('situacao', { cnpj: CNPJ })).body).toEqual({ endereco: 'https://api.exemplo.com.br/mcp', falha: null });
		mockUrlCliente = await escutar(express());
		expect((await chamar('pedido', { pedido: pedido(), cnpj: CNPJ })).body.falha).toBe(MSG.DESATUALIZADA);
		const tunel = express();
		tunel.use((req, res) => res.set('ngrok-error-code', 'ERR_NGROK_3200').status(404).send('<html>'));
		mockUrlCliente = await escutar(tunel);
		expect((await chamar('situacao', { cnpj: CNPJ })).body.falha).toBe(MSG.FORA);
		mockUrlCliente = 'http://127.0.0.1:1';
		expect((await chamar('situacao', { cnpj: CNPJ })).body.falha).toBe(MSG.FORA);
	});

	test('programa desconhecido e pedido errado', async () => {
		expect((await chamar('pedido', { pedido: pedido({ redirect_uri: 'https://mau.com' }), cnpj: CNPJ })).body.erro).toBeTruthy();
		expect((await chamar('pedido', { pedido: pedido({ code_challenge: '' }), cnpj: CNPJ })).body.recusa).toContain('error=invalid_request');
		expect((await chamar('retorno', { pedido: pedido({ redirect_uri: 'https://mau.com' }), codigo: 'c' })).status).toBe(422);
	});

	test('retorno com o código ou recusado', async () => {
		const u = new URL((await chamar('retorno', { pedido: pedido(), codigo: 'c1' })).body.retorno);
		expect(u.origin + u.pathname).toBe(CLAUDE);
		expect(Object.fromEntries(u.searchParams)).toEqual({ code: 'c1', state: 'x', iss: 'https://api.exemplo.com.br' });
		expect((await chamar('retorno', { pedido: pedido() })).body.retorno).toContain('error=access_denied');
	});
});
