/* Configurar IA do colaborador: quem pode abrir e o que o teste da conexão responde. Sem banco e sem rede. */
const mockBanco = () => ({ define: jest.fn(() => function Modelo() {}), query: jest.fn(async () => []) });
jest.mock('../../databases/sq_principal', () => mockBanco());
jest.mock('../../databases/sq_publico', () => mockBanco());
jest.mock('../../databases/sq_xlog', () => mockBanco());
jest.mock('../../mcp/conexoes', () => ({ MSG: jest.requireActual('../../mcp/conexoes').MSG, NO_PRAZO: '1', prazo: () => ({}), semBanco: () => false, permitido: jest.fn(async () => true), impedimento: jest.fn(async () => null) }));
jest.mock('../../mcp/cliente_api', () => ({ consultar: jest.fn(async () => ({ data: [{ titulo: 'Segredo' }] })) }));
jest.mock('../../utils/auditoria', () => ({ registrar: jest.fn(), ipDaRequisicao: () => '10.0.0.9' }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => false) }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `demo_${n}`, config: () => undefined, multiEmpresa: () => false }));

const principal = require('../../databases/sq_principal');
const publico = require('../../databases/sq_publico');
const xlog = require('../../databases/sq_xlog');
const helper = require('../../utils/helper.util');
const conexoes = require('../../mcp/conexoes');
const api = require('../../mcp/cliente_api');
const controller = require('../../controllers/parametro/assistentes');

const ENV = { ...process.env };
const original = global.fetch;
let conexao;
let uso;

async function chamar(acao, codigo, dados = {}) {
	const req = { userId: 7, params: { colaborador: String(codigo) }, query: { assistente: 'CLAUDE' }, body: {}, headers: {}, ...dados };
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(corpo) { this.corpo = corpo; return this; } };
	await controller[acao](req, res);
	return { status: res.statusCode, corpo: res.corpo };
}
const situacoes = (r) => Object.fromEntries(r.corpo.itens.map((i) => [i.chave, i.situacao]));

beforeEach(() => {
	jest.clearAllMocks();
	Object.assign(process.env, { MCP_LIGADO: 'S', MCP_URL_PUBLICA: 'https://api.exemplo.com.br', MCP_URL_SAXWEB: 'https://sax.exemplo.com.br' });
	global.fetch = jest.fn(async () => ({ status: 401, headers: new Headers({ 'www-authenticate': 'Bearer resource_metadata="x"' }) }));
	helper.verificarPermissao.mockResolvedValue(false);
	conexoes.permitido.mockResolvedValue(true);
	conexoes.impedimento.mockResolvedValue(null);
	api.consultar.mockResolvedValue({ data: [{ titulo: 'Segredo' }] });
	conexao = { id: 3, situacao: 'ATIVA', desde: '28/12/2026 10:00', validade: '26/06/2027 10:00' };
	uso = { quando: '28/12/2026 10:05', ferramenta: 'meus_avisos', resultado: 'SUCESSO' };
	publico.query.mockImplementation(async (sql, { replacements: { codigo } }) => (codigo === 99 ? [] : [{ codigo, nome: 'Ana' }]));
	principal.query.mockImplementation(async (sql, { replacements }) => (conexao && replacements.assistente === 'CLAUDE' ? [conexao] : []));
	xlog.query.mockImplementation(async () => (uso ? [uso] : []));
	jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterAll(() => { process.env = ENV; global.fetch = original; });

test.each(['configuracao', 'testar'])('%s de outro colaborador: 403 sem a 1073.03, e nada é consultado', async (acao) => {
	const r = await chamar(acao, 8);
	expect(r).toMatchObject({ status: 403, corpo: { permissao: '1073.03' } });
	expect(api.consultar).not.toHaveBeenCalled();
	expect(global.fetch).not.toHaveBeenCalled();
});

test('o próprio usuário abre a dele sem a 1073.03; de outro, com ela', async () => {
	const r = await chamar('configuracao', 7);
	expect(r.corpo).toMatchObject({ endereco: 'https://api.exemplo.com.br/mcp', colaborador: { codigo: 7, nome: 'Ana', proprio: true } });
	expect(r.corpo.assistentes.map((a) => [a.chave, a.conectado])).toEqual([['CLAUDE', true], ['CHATGPT', false]]);
	helper.verificarPermissao.mockImplementation(async (codigo) => codigo === '1073.03');
	expect((await chamar('configuracao', 8)).corpo.colaborador.proprio).toBe(false);
	expect((await chamar('configuracao', 99)).status).toBe(404);
});

test('no Acesso restrito e no "Acessar como", quem abriu não pode autorizar', async () => {
	expect((await chamar('configuracao', 7, { restrito: true })).corpo.colaborador.proprio).toBe(false);
	expect((await chamar('configuracao', 7, { acessadoPor: 1 })).corpo.colaborador.proprio).toBe(false);
});

test('tudo certo: pronto, sem devolver o conteúdo da consulta de teste', async () => {
	const r = await chamar('testar', 7);
	expect(r.corpo.pronto).toBe(true);
	expect(JSON.stringify(r.corpo)).not.toContain('Segredo');
	expect(api.consultar.mock.calls[0][0]).toMatchObject({ codigo: 7, conexao: 3 });
});

test('ainda não conectado: conexão, consulta e pergunta pendentes', async () => {
	conexao = null;
	const r = await chamar('testar', 7);
	expect(situacoes(r)).toEqual({ servidor: 'OK', empresa: 'OK', colaborador: 'OK', conexao: 'PENDENTE', consulta: 'PENDENTE', uso: 'PENDENTE' });
	expect(r.corpo.pronto).toBe(false);
	expect(api.consultar).not.toHaveBeenCalled();
});

test('servidor desligado ou endereço que não chega à API: falha com o motivo', async () => {
	global.fetch.mockResolvedValue({ status: 404, headers: new Headers() });
	expect((await chamar('testar', 7)).corpo.itens[0]).toMatchObject({ situacao: 'FALHA', texto: expect.stringContaining('HTTP 404') });
	global.fetch.mockRejectedValue(new Error('rede'));
	expect((await chamar('testar', 7)).corpo.itens[0].situacao).toBe('FALHA');
	process.env.MCP_LIGADO = 'N';
	global.fetch.mockClear();
	expect(situacoes(await chamar('testar', 7)).servidor).toBe('FALHA');
	expect(global.fetch).not.toHaveBeenCalled();
});

test('empresa sem o parâmetro e colaborador sem a permissão', async () => {
	conexoes.permitido.mockResolvedValue(false);
	conexoes.impedimento.mockResolvedValue(conexoes.MSG.DESLIGADO);
	expect(situacoes(await chamar('testar', 7))).toMatchObject({ empresa: 'FALHA', colaborador: 'PENDENTE', consulta: 'PENDENTE' });
	conexoes.permitido.mockResolvedValue(true);
	conexoes.impedimento.mockResolvedValue(conexoes.MSG.SEM_PERMISSAO);
	expect(situacoes(await chamar('testar', 7))).toMatchObject({ empresa: 'OK', colaborador: 'FALHA' });
});

test('consulta de teste ou última pergunta com problema', async () => {
	api.consultar.mockRejectedValue(Object.assign(new Error('Sem acesso'), { status: 403 }));
	uso.resultado = 'RECUSADA';
	expect(situacoes(await chamar('testar', 7))).toMatchObject({ conexao: 'OK', consulta: 'FALHA', uso: 'FALHA' });
});

test('assistente inválido: 422', async () => {
	expect((await chamar('testar', 7, { query: { assistente: 'TESTE' } })).status).toBe(422);
});

test('servidor próprio (central=1): o endereço fica com a tela e a consulta leva o token da aplicação', async () => {
	process.env.MCP_LIGADO = '';
	const r = await chamar('testar', 7, { query: { assistente: 'CLAUDE', central: '1' }, headers: { 'token-api-sax': 'app-1' } });
	expect(situacoes(r)).toEqual({ empresa: 'OK', colaborador: 'OK', conexao: 'OK', consulta: 'OK', uso: 'OK' });
	expect(global.fetch).not.toHaveBeenCalled();
	expect(api.consultar.mock.calls[0][0].tokenApi).toBe('app-1');
});
