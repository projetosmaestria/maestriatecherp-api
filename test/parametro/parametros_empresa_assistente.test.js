/* GET /parametros_sistema/empresa/:filial: o endereço do assistente de IA que a tela mostra. Sem banco. */
jest.mock('../../databases/sq_principal', () => ({ define: jest.fn(() => function Modelo() {}), query: jest.fn(async (sql) => (/FROM empresas WHERE FILIAL/.test(sql) ? [{ filial: 1, nome: 'Loja', razao_social: 'Loja Ltda' }] : [])) }));
jest.mock('../../databases/sq_publico', () => ({ define: jest.fn(() => function Modelo() {}), query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_financeiro', () => ({ define: jest.fn(() => function Modelo() {}), query: jest.fn(async () => []) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `demo_${n}`, prefixo: () => 'demo', chave: () => 'demo', multiEmpresa: () => false }));
jest.mock('../../utils/parametros_cliente', () => ({ ...jest.requireActual('../../utils/parametros_cliente'), colunasExistentes: jest.fn(async () => []), empresaDoLogin: jest.fn(async () => ({ filial: 1 })) }));
jest.mock('../../services/parametro/empresa', () => ({ liberada: jest.fn(async () => true) }));

const empresas = require('../../services/parametro/empresa');
const { empresa } = require('../../controllers/parametro/parametros_sistema');

async function abrir() {
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(corpo) { this.corpo = corpo; return this; } };
	await empresa({ params: { filial: '1' }, userId: 7 }, res);
	return res;
}

const ENV = { ...process.env };
beforeEach(() => Object.assign(process.env, { MCP_LIGADO: 'S', MCP_URL_PUBLICA: 'https://api.exemplo.com.br', MCP_URL_SAXWEB: 'https://sax.exemplo.com.br' }));
afterAll(() => { process.env = ENV; });

test('com os assistentes ligados no servidor, devolve o endereço para conectar', async () => {
	const r = await abrir();
	expect(r.statusCode).toBe(200);
	expect(r.corpo.assistente_endereco).toBe('https://api.exemplo.com.br/mcp');
});

test('desligados ou sem endereço válido, devolve null', async () => {
	process.env.MCP_LIGADO = 'N';
	expect((await abrir()).corpo.assistente_endereco).toBeNull();
	Object.assign(process.env, { MCP_LIGADO: 'S', MCP_URL_PUBLICA: 'http://interno:3010' });
	expect((await abrir()).corpo.assistente_endereco).toBeNull();
});

test('empresa não liberada ao usuário: 404, sem o endereço', async () => {
	empresas.liberada.mockResolvedValueOnce(false);
	const r = await abrir();
	expect(r.statusCode).toBe(404);
	expect(r.corpo.assistente_endereco).toBeUndefined();
});
