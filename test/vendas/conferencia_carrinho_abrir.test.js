/*
 * Carrinho da abertura da conferência no SAX Separação (chamado 52471): o código lido manda. Caso real: leu o 000040
 * e a API abriu o carrinho de id 40, que se chamava 000031 (livre), e recusou. O id só vale quando nenhum carrinho da
 * empresa tem aquele código. Sem banco (comum simulado). Rodar: npx jest test/vendas/conferencia_carrinho_abrir
 */

jest.mock('../../services/vendas/conferencia/contexto', () => ({}));
jest.mock('../../services/vendas/conferencia/trava', () => ({}));
jest.mock('../../services/vendas/conferencia/comum', () => ({
	texto: (v) => (v === null || v === undefined ? '' : String(v).trim()),
	dataSql: (v) => v || null,
	PRI: () => 'demo_principal',
	PUB: () => 'demo_publico',
	primeira: jest.fn(),
}));

const c = require('../../services/vendas/conferencia/comum');
const { carrinhoParaAbrir } = require('../../services/vendas/conferencia/pedidos');

const carrinhos = [
	{ id: 40, empresa_id: 1, codigo: '000031', nome: '000031', situacao: 'L', ativo: 'S' },
	{ id: 49, empresa_id: 1, codigo: '000040', nome: '000040', situacao: 'AC', pedido_atual_id: 344498, ativo: 'S' },
	{ id: 60, empresa_id: 2, codigo: '000040', nome: '000040', situacao: 'AC', ativo: 'S' },
];

beforeEach(() => {
	c.primeira.mockReset();
	// Simula o banco: filtra pelos parâmetros que a consulta usa (código + empresa, ou só o id)
	c.primeira.mockImplementation(async (sql, p) => {
		const achado = /codigo = :cod/.test(sql)
			? carrinhos.find((x) => x.codigo === p.cod && x.empresa_id === p.f)
			: carrinhos.find((x) => x.id === p.id);
		return achado || null;
	});
});

const empresa = { filial: 1 };

describe('carrinhoParaAbrir', () => {
	test('caso do chamado: lido 000040 abre o 000040 (id 49), não o id 40 (000031)', async () => {
		const cx = await carrinhoParaAbrir({}, '000040', empresa);
		expect(cx.id).toBe(49);
		expect(cx.codigo).toBe('000040');
		expect(c.primeira).toHaveBeenCalledTimes(1);
		expect(c.primeira.mock.calls[0][0]).not.toMatch(/id = :id/);
	});

	test('usa o carrinho da empresa da estação quando outra empresa tem o mesmo código', async () => {
		const cx = await carrinhoParaAbrir({}, '000040', { filial: 2 });
		expect(cx.id).toBe(60);
	});

	test('número sem carrinho com esse código ainda é aceito como id', async () => {
		const cx = await carrinhoParaAbrir({}, '49', empresa);
		expect(cx.id).toBe(49);
		expect(c.primeira).toHaveBeenCalledTimes(2);
	});

	test('código com letras que não existe não procura pelo id', async () => {
		expect(await carrinhoParaAbrir({}, 'ABC', empresa)).toBeNull();
		expect(c.primeira).toHaveBeenCalledTimes(1);
	});

	test('vazio não consulta', async () => {
		expect(await carrinhoParaAbrir({}, '  ', empresa)).toBeNull();
		expect(c.primeira).not.toHaveBeenCalled();
	});

	test('consultas com FOR UPDATE (trava o carrinho na transação)', async () => {
		await carrinhoParaAbrir({}, '000040', empresa);
		expect(c.primeira.mock.calls[0][0]).toMatch(/FOR UPDATE/);
	});
});
