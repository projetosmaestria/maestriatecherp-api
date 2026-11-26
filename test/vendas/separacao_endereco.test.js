/*
 * Endereço de cada item na separação do aplicativo (GET /movimento_pro_orca/produtos-app/:pedido, decisão 13 do
 * endereçamento): endereço ativo do setor de estoque e da empresa do pedido; o principal, ou sem principal o primeiro
 * pelo nome; lista ordenada pelo endereço (sem endereço no fim). Contrato do aplicativo mantido: enderecamento_nome e
 * enderecamento_codigo (null sem endereço), mais enderecamento_qtd. Sem banco (modelos simulados).
 * Rodar: npx jest test/vendas/separacao_endereco
 */

jest.mock('../../databases/sq_principal', () => ({
	transaction: jest.fn(),
	query: jest.fn(),
	QueryTypes: { SELECT: 'SELECT' },
}));
jest.mock('../../models/vendas/pedido', () => ({ findOne: jest.fn() }));
jest.mock('../../models/parametro/empresa_parametros', () => ({ findOne: jest.fn(async () => null) }));
jest.mock('../../models/vendas/movimento_pro_orca', () => ({ findOne: jest.fn(async () => null) }));
jest.mock('../../models/vendas/movimento_pro_orca_hist', () => ({ create: jest.fn() }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/obs_orc', () => ({ create: jest.fn() }));
jest.mock('../../models/vendas/pedido_item', () => ({ update: jest.fn() }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'demo', banco: (b) => `demo_${b}` }));
// Endereços: banco do endereçamento simulado (a escolha é a de services/enderecamento/local_produto.js)
jest.mock('../../services/enderecamento/banco', () => ({
	PRI: () => '`t_principal`',
	PUB: () => '`t_publico`',
	consultar: jest.fn(async () => []),
}));

const database = require('../../databases/sq_principal');
const Pedido = require('../../models/vendas/pedido');
const bancoEnd = require('../../services/enderecamento/banco');
const servico = require('../../services/vendas/movimento_pro_orca');

const item = (produto, x = {}) => ({ pro_orca_id: 600 + produto, orcamento_id: 100, produto_id: produto, sequencia_pro_orca: produto, quantidade_orcada: 1, quantidade_separada: 0, controla_lote: 0, ...x });

beforeEach(() => {
	jest.clearAllMocks();
	Pedido.findOne.mockResolvedValue({ codigo: 100, filial: 1, setor_id: 2, status: 1 });
	database.query.mockResolvedValue([[item(7), item(8), item(9)]]);
});

describe('endereço na separação do aplicativo', () => {
	test('usa o setor de estoque e a empresa do pedido, só endereços ativos; a consulta dos itens não junta mais os vínculos', async () => {
		bancoEnd.consultar.mockImplementation(async (sql, repl) => {
			expect(sql).toMatch(/e\.ativo = 1/);
			expect(sql).toMatch(/a\.setor_id = :setor/);
			expect(sql).toMatch(/e\.id_filial = :filial/);
			expect(repl).toMatchObject({ setor: 2, filial: 1, produtos: [7, 8, 9] });
			return [];
		});
		await servico.obterProdutosParaSeparacaoApp(100);
		expect(bancoEnd.consultar).toHaveBeenCalledTimes(1);
		expect(database.query.mock.calls[0][0]).not.toMatch(/vinculo_prod_enderecamento/);
	});

	test('principal; sem principal, o primeiro pelo nome; lista ordenada pelo endereço e sem endereço no fim', async () => {
		bancoEnd.consultar.mockResolvedValue([
			{ produto_id: 7, principal: 'N', codigo: 31, nome: 'B1-10' },
			{ produto_id: 7, principal: 'N', codigo: 32, nome: 'B1-2' },
			{ produto_id: 8, principal: 'S', codigo: 40, nome: 'C9' },
			{ produto_id: 8, principal: 'N', codigo: 41, nome: 'A1' },
		]);
		const r = await servico.obterProdutosParaSeparacaoApp(100);
		expect(r.produtos.map((p) => [p.produto_id, p.enderecamento_nome, p.enderecamento_codigo, p.enderecamento_qtd])).toEqual([
			[7, 'B1-2', 32, 2],
			[8, 'C9', 40, 2],
			[9, null, null, 0],
		]);
		expect(r).toMatchObject({ filial_id: 1, setor_id: 2 });
	});

	test('endereço inativo não conta: com o principal inativo vale o primeiro ativo pelo nome', async () => {
		// a consulta já filtra e.ativo = 1: o principal inativo (C9) não vem
		bancoEnd.consultar.mockResolvedValue([{ produto_id: 8, principal: 'N', codigo: 41, nome: 'A1' }]);
		const r = await servico.obterProdutosParaSeparacaoApp(100);
		expect(r.produtos.find((p) => p.produto_id === 8)).toMatchObject({ enderecamento_nome: 'A1', enderecamento_codigo: 41 });
	});

	test('pedido sem setor: filtra só pela empresa do pedido', async () => {
		Pedido.findOne.mockResolvedValue({ codigo: 100, filial: 3, setor_id: 0, status: 1 });
		bancoEnd.consultar.mockImplementation(async (sql, repl) => {
			expect(sql).not.toMatch(/a\.setor_id = :setor/);
			expect(repl).toMatchObject({ filial: 3 });
			return [];
		});
		await servico.obterProdutosParaSeparacaoApp(100);
		expect(bancoEnd.consultar).toHaveBeenCalledTimes(1);
	});
});
