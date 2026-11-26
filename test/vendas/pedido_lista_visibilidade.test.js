/*
 * Lista antiga de orçamentos/pedidos (GET /pedido: controllers/vendas/pedido.js index + services/vendas/pedidos.js list),
 * com a visibilidade de Vendas que faltava: sem 017.03 e 019.03 responde 403 (exceções: a separação do aplicativo,
 * tela=separacao, e a escolha de pedidos do PPCP, tela=ppcp com 424.02); só as empresas liberadas ao usuário
 * (pedido_venda_parametros.visibilidade, com PERMISSAO_FILIAL_SETOR); sem 017.13 nem 019.09 só os pedidos em que ele
 * é o vendedor ou o técnico; projeto por ID_PROJETO ou PROJETO_SERVICO_ID. Sem banco.
 * Rodar: npx jest test/vendas/pedido_lista_visibilidade.test.js
 */
const mockModelo = () => ({
	belongsTo: jest.fn(), hasMany: jest.fn(), hasOne: jest.fn(), belongsToMany: jest.fn(), prototype: {},
	findOne: jest.fn(async () => null), findAll: jest.fn(async () => []), count: jest.fn(async () => 0),
});
jest.mock('../../databases/sq_principal', () => ({ define: jest.fn(() => mockModelo()), query: jest.fn(async () => []), escape: (v) => `'${v}'` }));
jest.mock('../../databases/sq_publico', () => ({ define: jest.fn(() => mockModelo()), query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_financeiro', () => ({ define: jest.fn(() => mockModelo()), query: jest.fn(async () => []) }));
jest.mock('../../databases/sq_producao', () => ({ define: jest.fn(() => mockModelo()), query: jest.fn(async () => [[]]) }));
jest.mock('../../databases/sq_xlog', () => ({ define: jest.fn(() => mockModelo()), query: jest.fn(async () => []) }));
jest.mock('../../models/vendas/pedido', () => ({ findAll: jest.fn(async () => []), count: jest.fn(async () => 0), findOne: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({
	...jest.requireActual('../../utils/helper.util'),
	verificarPermissao: jest.fn(async () => true), verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v,
}));
jest.mock('../../utils/banco_empresa', () => ({ ...jest.requireActual('../../utils/banco_empresa'), banco: (n) => `teste_${n}`, prefixo: () => 'teste' }));
jest.mock('../../controllers/vendas/pedido_venda_parametros', () => ({ visibilidade: jest.fn(async (req, a) => ` AND (${a}.FILIAL = 0 OR ${a}.FILIAL IN (1))`) }));

const helper = require('../../utils/helper.util');
const Pedido = require('../../models/vendas/pedido');
const regrasVenda = require('../../controllers/vendas/pedido_venda_parametros');
const controller = require('../../controllers/vendas/pedido');

function pedir(fn, req) {
	return new Promise((resolve) => {
		const res = {
			statusCode: 200,
			status(c) { this.statusCode = c; return this; },
			json(d) { resolve({ status: this.statusCode, body: d }); },
			send(d) { resolve({ status: this.statusCode, body: d }); },
		};
		fn({ userId: 9, supervisor: 'N', headers: {}, query: {}, params: {}, body: {}, ...req }, res);
	});
}
const sem = (...codigos) => helper.verificarPermissao.mockImplementation(async (c) => !codigos.includes(c));
// Condições do findAll em texto (literais pelo SQL, objetos pelas chaves)
function condicoes() {
	const where = Pedido.count.mock.calls[0][0].where;
	const lista = Array.isArray(where) ? where : [where];
	const texto = (c) => {
		if (!c || typeof c !== 'object') return String(c);
		if (c.val) return c.val;
		const partes = [...Object.keys(c), ...Object.getOwnPropertySymbols(c)].map((k) => `${String(k)}:${texto(c[k])}`);
		return Array.isArray(c) ? c.map(texto).join(' | ') : `{${partes.join(', ')}}`;
	};
	return lista.map(texto).join(' || ');
}

beforeEach(() => {
	jest.clearAllMocks();
	helper.verificarPermissao.mockImplementation(async () => true);
});

describe('GET /pedido: permissão de consulta', () => {
	test('sem 017.03 e 019.03: 403 com o caminho e nenhuma consulta', async () => {
		sem('017.03', '019.03');
		const r = await pedir(controller.index, { query: { projeto: '7' } });
		expect(r.status).toBe(403);
		expect(r.body.message).toMatch('017.03');
		expect(r.body.message).toMatch('019.03');
		expect(Pedido.findAll).not.toHaveBeenCalled();
	});

	test('só uma das duas basta', async () => {
		sem('017.03');
		const r = await pedir(controller.index, {});
		expect(r.status).toBe(200);
	});

	test('exceções: separação do aplicativo e escolha de pedidos do PPCP com 424.02', async () => {
		sem('017.03', '019.03');
		expect((await pedir(controller.index, { query: { tela: 'separacao' } })).status).toBe(200);
		expect((await pedir(controller.index, { query: { tela: 'ppcp' } })).status).toBe(200);
		sem('017.03', '019.03', '424.02');
		expect((await pedir(controller.index, { query: { tela: 'ppcp' } })).status).toBe(403);
	});
});

describe('GET /pedido: visibilidade', () => {
	test('só as empresas liberadas (regra de Vendas sobre cad_orca)', async () => {
		await pedir(controller.index, {});
		expect(regrasVenda.visibilidade).toHaveBeenCalledWith(expect.objectContaining({ userId: 9 }), 'cad_orca');
		expect(condicoes()).toMatch('cad_orca.FILIAL IN (1)');
	});

	test('sem 017.13 nem 019.09: só os pedidos em que é vendedor ou técnico; com uma delas, todos', async () => {
		sem('017.13', '019.09');
		await pedir(controller.index, {});
		const c = condicoes();
		expect(c).toMatch('vendedor:9');
		expect(c).toMatch('tecnico_execucao_os_id:9');
		expect(c).toMatch('tecnico_orcamento_os_id:9');
		jest.clearAllMocks();
		sem('017.13');
		await pedir(controller.index, {});
		expect(condicoes()).not.toMatch('vendedor:9');
	});

	test('projeto: pelo ID_PROJETO ou pelo PROJETO_SERVICO_ID', async () => {
		await pedir(controller.index, { query: { projeto: '7' } });
		expect(condicoes()).toMatch('(cad_orca.ID_PROJETO = 7 OR cad_orca.PROJETO_SERVICO_ID = 7)');
	});
});
