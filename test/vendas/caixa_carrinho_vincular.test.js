/*
 * Vincular o carrinho lido no aplicativo (chamado 52471): o carrinho é o do caixa_id (o que a leitura mostrou) ou o do
 * código exato; o número lido não pode cair em outro carrinho cujo id interno é esse número. Caso real: leu 000042
 * (id 51, livre) e a API pegou o id 42 (código 000033, aguardando conferência do pedido 343805).
 * Sem banco (modelos simulados). Rodar: npx jest test/vendas/caixa_carrinho_vincular
 */

jest.mock('../../databases/sq_principal', () => ({ transaction: jest.fn(), query: jest.fn() }));
jest.mock('../../models/vendas/caixa_carrinho', () => ({ findOne: jest.fn() }));
jest.mock('../../models/vendas/caixa_carrinho_historico', () => ({ create: jest.fn(async () => ({})), update: jest.fn(async () => [1]) }));
jest.mock('../../models/vendas/colaborador', () => ({ findOne: jest.fn(async () => null) }));
jest.mock('../../models/vendas/pedido', () => ({ findOne: jest.fn(async () => null) }));
jest.mock('../../models/vendas/movimento_pro_orca', () => ({ findOne: jest.fn(async () => null) }));
jest.mock('../../utils/helper.util', () => ({ verificarDecodificarPk: (v) => v, verificarCodificarPk: (v) => v }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'demo' }));
jest.mock('../../services/vendas/movimento_pro_orca', () => ({ separacaoDeOutro: jest.fn(async () => false) }));

const CaixaCarrinho = require('../../models/vendas/caixa_carrinho');
const servico = require('../../services/vendas/caixa_carrinho');

const carrinhos = [
	{ id: 42, codigo: '000033', nome: '000033', ativo: 'S', situacao: 'AC', pedido_atual_id: 343805, empresa_id: 1 },
	{ id: 51, codigo: '000042', nome: '000042', ativo: 'S', situacao: 'L', empresa_id: 1 },
];
const instancia = (c) => ({ ...c, dataValues: { ...c }, save: jest.fn(async () => {}) });
const casa = (c, where) => Object.entries(where).every(([k, v]) => String(c[k]) === String(v));

beforeEach(() => {
	jest.clearAllMocks();
	// Simula o banco: o primeiro carrinho (pela ordem do id) que casa com o filtro; o filtro do carrinho anterior do
	// usuário (com situacao) não encontra nada
	CaixaCarrinho.findOne.mockImplementation(async ({ where }) => {
		if ('situacao' in where) return null;
		const c = carrinhos.find((x) => casa(x, where));
		return c ? instancia(c) : null;
	});
});

// Só as consultas que localizam o carrinho lido
const filtros = () => CaixaCarrinho.findOne.mock.calls.map(([o]) => o.where).filter((w) => !('situacao' in w));

describe('vincular: qual carrinho é usado', () => {
	test('caso do chamado: caixa_id 51 + código 000042 vincula o 000042, não o id 42', async () => {
		const r = await servico.vincular({ caixa_id: 51, codigo: '000042', pedido_id: 1 }, 5);
		expect(r.success).toBe(true);
		expect(r.data.codigo).toBe('000042');
		expect(filtros()).toEqual([{ id: 51 }]);
	});

	test('só com o código, busca o código exato e não cai no carrinho de id 42', async () => {
		const r = await servico.vincular({ codigo: '000042' }, 5);
		expect(r.data.id).toBe(51);
		expect(filtros()).toEqual([{ codigo: '000042' }]);
	});

	test('código sem carrinho: ainda aceita o id no campo codigo', async () => {
		const r = await servico.vincular({ codigo: '51' }, 5);
		expect(r.data.id).toBe(51);
		expect(filtros()).toEqual([{ codigo: '51' }, { id: 51 }]);
	});

	test('carrinho aguardando conferência continua recusado quando é ele o lido', async () => {
		await expect(servico.vincular({ codigo: '000033' }, 5)).rejects.toThrow(/aguardando a conferência do pedido 343805/);
	});

	test('filtra pela empresa informada', async () => {
		await servico.vincular({ caixa_id: 51, empresa_id: 1 }, 5);
		expect(filtros()).toEqual([{ id: 51, empresa_id: 1 }]);
	});

	test('código que não existe: carrinho não encontrado', async () => {
		await expect(servico.vincular({ codigo: 'XYZ' }, 5)).rejects.toThrow(/não foi encontrado/);
	});
});
