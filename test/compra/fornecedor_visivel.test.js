/* Consulta do fornecedor pelo código (prévia, "Mais ações" e assistentes de IA): só os que o usuário vê na listagem. Sem banco. */
jest.mock('../../databases/sq_publico', () => ({ define: jest.fn(() => function Modelo() {}), query: jest.fn() }));
jest.mock('../../models/vendas/permissoes', () => ({ findAll: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ ...jest.requireActual('../../utils/helper.util'), verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: async () => '', permitidas: async () => null }));
jest.mock('../../services/estoque/unidades', () => ({}));
jest.mock('../../services/estoque/saldos_terceiros', () => ({ consultar: jest.fn(async () => ({ data: [] })) }));
jest.mock('../../controllers/compra/fornecedor_contatos', () => ({ ler: jest.fn(async () => []) }));
jest.mock('../../utils/modulos_cliente', () => ({ ativo: async () => false }));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), prefixo: () => 'demo', banco: (n) => `demo_${n}`, config: () => undefined }));

const publico = require('../../databases/sq_publico');
const Permissoes = require('../../models/vendas/permissoes');
const acoes = require('../../controllers/compra/fornecedor_acoes');

const ACOES = ['resumo', 'credito', 'compras', 'vinculados', 'contatos', 'saldos'];
let tipos;
let modo;
let lista;

async function chamar(acao, dados = {}) {
	const req = { userId: 7, supervisor: 'N', params: { id: '50' }, query: {}, headers: {}, ...dados };
	const res = { statusCode: 200, status(s) { this.statusCode = s; return this; }, json(c) { this.corpo = c; return this; } };
	await acoes[acao](req, res);
	return { status: res.statusCode, corpo: res.corpo };
}

beforeEach(() => {
	[tipos, modo, lista] = [['002.13'], 'B', []];
	Permissoes.findAll.mockImplementation(async () => tipos.map((operacoes) => ({ operacoes })));
	publico.query.mockReset().mockImplementation(async (sql) => {
		if (sql.includes('FORNECEDOR_COLABORADOR modo')) return [{ modo }];
		if (sql.includes('fornecedor_colaborador WHERE')) return lista.map((f) => ({ f }));
		if (/FROM cad_forn/.test(sql)) return [{ codigo: 50, razao_social: 'Indústria', ativ_empr: 'I' }];
		return [{}];
	});
	jest.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => console.error.mockRestore());

test.each(ACOES)('%s: 403 com o tipo não liberado, sem consultar mais nada', async (acao) => {
	tipos = ['002.12'];
	const r = await chamar(acao);
	expect(r.status).toBe(403);
	expect(r.corpo).toEqual({ message: expect.stringContaining('002.12 a 002.18') });
	expect(publico.query).toHaveBeenCalledTimes(1);
});

test.each(ACOES)('%s: 403 fora da lista do colaborador', async (acao) => {
	[modo, lista] = ['L', [51]];
	expect(await chamar(acao)).toMatchObject({ status: 403, corpo: { message: expect.stringContaining('lista de fornecedores') } });
});

test('liberado pelo tipo e pela lista: abre a prévia', async () => {
	[modo, lista] = ['L', [50]];
	expect(await chamar('resumo')).toMatchObject({ status: 200, corpo: { razao_social: 'Indústria' } });
});

test('supervisor vê todos', async () => {
	[tipos, modo, lista] = [[], 'L', []];
	expect((await chamar('resumo', { supervisor: 'S' })).status).toBe(200);
	expect(Permissoes.findAll).not.toHaveBeenCalled();
});
