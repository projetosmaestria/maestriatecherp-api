/* Rota /mcp (mcp/index.js): chave MCP_LIGADO, desafio 401, protocolo anterior e erros da API. A API é simulada. */
jest.mock('../../mcp/cliente_api', () => ({ ...jest.requireActual('../../mcp/cliente_api'), consultar: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), multiEmpresa: () => false }));
const express = require('express');
const request = require('supertest');
const mcp = require('../../mcp');
const { emitirConexao } = require('../../mcp/acesso');
const api = require('../../mcp/cliente_api');

// O teste do limite faz 61 consultas: os 5 s padrão podem não bastar com o servidor de testes carregado
jest.setTimeout(30000);

function subir(ligado = 'S') {
	process.env.MCP_LIGADO = ligado;
	const app = express();
	app.use(express.json());
	mcp.montar(app);
	return app;
}
const enviar = (app, method, params, token = emitirConexao({ codigo: 7 })) => {
	const r = request(app).post('/mcp').set('accept', 'application/json, text/event-stream');
	if (token) r.set('authorization', `Bearer ${token}`);
	return r.send({ jsonrpc: '2.0', id: 1, method, params });
};
/** Resultado em JSON ou no evento SSE. */
const ler = (r) => JSON.parse(r.headers['content-type'].includes('event-stream') ? r.text.split('\n').find((l) => l.startsWith('data: {')).slice(6) : r.text).result;

beforeEach(() => { process.env.SECRET = 'segredo'; api.consultar.mockReset(); jest.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { jest.restoreAllMocks(); delete process.env.MCP_LIGADO; });

test('desligado (padrão): a rota não existe', async () => {
	expect((await enviar(subir(''), 'tools/list', {})).status).toBe(404);
});

test('sem token ou com token inválido: 401 com WWW-Authenticate', async () => {
	for (const token of [null, 'xyz']) {
		const r = await enviar(subir(), 'tools/list', {}, token);
		expect(r.status).toBe(401);
		expect(r.headers['www-authenticate']).toMatch(/^Bearer/);
	}
	expect(api.consultar).not.toHaveBeenCalled();
});

test('lista as ferramentas, todas marcadas como só leitura', async () => {
	const { tools } = ler(await enviar(subir(), 'tools/list', {}));
	expect(tools).toHaveLength(13);
	for (const t of tools) expect(t.annotations).toMatchObject({ readOnlyHint: true, destructiveHint: false });
});

test('consulta como o usuário da conexão', async () => {
	api.consultar.mockResolvedValue({ total: 1, data: [{ codigo: 3, nome: 'Loja', doc: '962.731.359-91' }] });
	const r = ler(await enviar(subir(), 'tools/call', { name: 'buscar_clientes', arguments: { texto: 'loja' } }));
	expect(JSON.parse(r.content[0].text)).toMatchObject({ total: 1, registros: [{ codigo: 3, nome: 'Loja', doc: '***.***.359-**' }] });
	expect(api.consultar.mock.calls[0][0]).toMatchObject({ codigo: 7 });
	expect(api.consultar.mock.calls[0][1]).toBe('/cliente');
});

test('recusa da API vira erro da ferramenta; falha interna não mostra detalhes', async () => {
	api.consultar.mockRejectedValueOnce(new api.ErroApi(403, 'Você não tem a permissão 001.01'));
	let r = ler(await enviar(subir(), 'tools/call', { name: 'buscar_clientes', arguments: {} }));
	expect(r).toMatchObject({ isError: true, content: [{ text: 'Você não tem a permissão 001.01' }] });
	api.consultar.mockRejectedValueOnce(new Error('ER_ACCESS_DENIED senha'));
	r = ler(await enviar(subir(), 'tools/call', { name: 'buscar_clientes', arguments: {} }));
	expect(r).toMatchObject({ isError: true, content: [{ text: 'Não foi possível concluir a consulta.' }] });
});

test('60 consultas por minuto por usuário', async () => {
	api.consultar.mockResolvedValue({ total: 0, data: [] });
	const app = subir();
	const token = emitirConexao({ codigo: 99 });
	let ultima;
	for (let i = 0; i < 61; i++) ultima = ler(await enviar(app, 'tools/call', { name: 'buscar_clientes', arguments: {} }, token));
	expect(ultima.isError).toBe(true);
	expect(ultima.content[0].text).toContain('Limite de 60');
	expect(api.consultar).toHaveBeenCalledTimes(60);
});
