/*
 * Comissão em nota com vários pedidos: cada item da nota recebe os vendedores do pedido de origem pelo vínculo exato
 * gravado no faturamento (k-ésimo vínculo de produto em itens_ped_fatur = item k da nota), e não pelo produto/quantidade.
 */
const mockConsultas = { vinculos: [], vend: [], cab: [], pedidos: [] };
jest.mock('../../services/financeiro/baixa/banco', () => ({
	PRI: () => 'teste_principal', PUB: () => 'teste_publico', FIN: () => 'teste_financeiro',
	consultar: jest.fn(async (sql) => {
		if (/FROM teste_principal\.pedidos_nf/.test(sql)) return mockConsultas.pedidos;
		if (/FROM teste_principal\.itens_ped_fatur/.test(sql)) return mockConsultas.vinculos;
		if (/FROM teste_principal\.vend_orca/.test(sql)) return mockConsultas.vend;
		if (/FROM teste_principal\.cad_orca/.test(sql)) return mockConsultas.cab;
		return [];
	}),
}));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'teste', banco: (x) => x }));

const { vendedoresDosItens } = require('../../services/vendas/comissao_motor/dados');

// Pedido 10 do vendedor 4 e pedido 20 do vendedor 7
function preparar(vinculos) {
	mockConsultas.pedidos = [{ pedido: 10 }, { pedido: 20 }];
	mockConsultas.vend = [{ pedido: 10, vendedor: 4 }, { pedido: 20, vendedor: 7 }];
	mockConsultas.cab = [{ pedido: 10, vendedor: 4 }, { pedido: 20, vendedor: 7 }];
	mockConsultas.vinculos = vinculos;
}

describe('vendedoresDosItens', () => {
	test('mesmo produto e mesma quantidade em dois pedidos de vendedores diferentes: cada item fica com o vendedor do seu pedido', async () => {
		// Pedido 20 faturado primeiro (ordem dos pedidos na nota), depois o 10
		preparar([
			{ pedido: 20, tipo: 'P', quantidade: 5, chave: 100 },
			{ pedido: 10, tipo: 'P', quantidade: 5, chave: 100 },
		]);
		const produtos = [{ item: 1, produto: 100, quantidade: 5 }, { item: 2, produto: 100, quantidade: 5 }];
		await vendedoresDosItens(null, 1, produtos, []);
		expect(produtos[0].vendedores).toEqual([7]);
		expect(produtos[1].vendedores).toEqual([4]);
	});

	test('quantidade da nota diferente da do vínculo (unidade convertida): segue a posição, não a quantidade', async () => {
		// Item 1 veio do pedido 10 (2 CX = 20 UN na nota); item 2 do pedido 20 (20 UN). Pela quantidade, os dois trocariam de vendedor.
		preparar([
			{ pedido: 10, tipo: 'P', quantidade: 2, chave: 100 },
			{ pedido: 20, tipo: 'P', quantidade: 20, chave: 100 },
		]);
		const produtos = [{ item: 1, produto: 100, quantidade: 20 }, { item: 2, produto: 100, quantidade: 20 }];
		await vendedoresDosItens(null, 1, produtos, []);
		expect(produtos.map((p) => p.vendedores)).toEqual([[4], [7]]);
	});

	test('serviços numerados à parte dos produtos', async () => {
		preparar([
			{ pedido: 10, tipo: 'P', quantidade: 1, chave: 100 },
			{ pedido: 10, tipo: 'S', quantidade: 1, chave: 300 },
			{ pedido: 20, tipo: 'P', quantidade: 1, chave: 100 },
			{ pedido: 20, tipo: 'S', quantidade: 1, chave: 300 },
		]);
		const produtos = [{ item: 1, produto: 100, quantidade: 1 }, { item: 2, produto: 100, quantidade: 1 }];
		const servicos = [{ item: 1, servico: 300, quantidade: 1 }, { item: 2, servico: 300, quantidade: 1 }];
		await vendedoresDosItens(null, 1, produtos, servicos);
		expect(produtos.map((p) => p.vendedores)).toEqual([[4], [7]]);
		expect(servicos.map((p) => p.vendedores)).toEqual([[4], [7]]);
	});

	test('vínculos que não batem com os itens (nota de outro caminho): volta a achar pelo produto e pela quantidade', async () => {
		preparar([
			{ pedido: 20, tipo: 'P', quantidade: 3, chave: 200 },
			{ pedido: 10, tipo: 'P', quantidade: 5, chave: 100 },
		]);
		// Itens em outra ordem e um item a mais (sem vínculo)
		const produtos = [{ item: 1, produto: 100, quantidade: 5 }, { item: 2, produto: 200, quantidade: 3 }, { item: 3, produto: 999, quantidade: 1 }];
		await vendedoresDosItens(null, 1, produtos, []);
		expect(produtos[0].vendedores).toEqual([4]);
		expect(produtos[1].vendedores).toEqual([7]);
		expect(produtos[2].vendedores).toBeUndefined();
	});

	test('nota de um pedido só: itens ficam sem a lista (valem todos os vendedores da nota)', async () => {
		preparar([{ pedido: 10, tipo: 'P', quantidade: 1, chave: 100 }]);
		mockConsultas.pedidos = [{ pedido: 10 }];
		const produtos = [{ item: 1, produto: 100, quantidade: 1 }];
		await vendedoresDosItens(null, 1, produtos, []);
		expect(produtos[0].vendedores).toBeUndefined();
	});
});
