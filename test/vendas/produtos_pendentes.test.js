const pp = require('../../services/vendas/produtos_pendentes');

const item = (pedido, produto, pendente, data, extra = {}) => ({ chave: `${pedido}:${produto}:0`, pedido, produto, pendente, data_cadastro: data, hora_cadastro: '08:00:00', ...extra });

describe('Produtos pendentes: quantidade pendente', () => {
	test('na unidade base: o fator multiplica (o desktop dividia)', () => {
		// 5 embalagens de 15 = 75 na unidade base
		expect(pp.pendenteItem({ quantidade: 5, qtde_mov: 0, qtde_separada: 0, fator: 15, tipo: '3' })).toBe(75);
	});
	test('vale o maior entre o separado e o que falta faturar', () => {
		expect(pp.pendenteItem({ quantidade: 10, qtde_mov: 6, qtde_separada: 0, fator: 1 })).toBe(4);
		expect(pp.pendenteItem({ quantidade: 10, qtde_mov: 6, qtde_separada: 7, fator: 1 })).toBe(7);
	});
	test('fator zero vale 1 e pedido do tipo 5 entra negativo', () => {
		expect(pp.pendenteItem({ quantidade: 3, qtde_mov: 0, qtde_separada: 0, fator: 0 })).toBe(3);
		expect(pp.pendenteItem({ quantidade: 3, qtde_mov: 0, qtde_separada: 0, fator: 1, tipo: '5' })).toBe(-3);
	});
});

describe('Produtos pendentes: distribuição do estoque', () => {
	test('do pedido mais antigo para o mais novo, item a item', () => {
		const itens = [item(20, 1, 4, '2026-11-10'), item(10, 1, 5, '2026-11-01'), item(30, 1, 3, '2026-11-20')];
		const { porItem } = pp.distribuir(itens, new Map([[1, 7]]));
		expect(porItem.get('10:1:0')).toEqual({ atendimento: 'atende', atendivel: 5 });
		expect(porItem.get('20:1:0')).toEqual({ atendimento: 'parcial', atendivel: 2 });
		expect(porItem.get('30:1:0')).toEqual({ atendimento: 'sem', atendivel: 0 });
	});
	test('mesma data: desempata pela hora e pelo número do pedido', () => {
		const itens = [item(2, 1, 1, '2026-11-01'), item(1, 1, 1, '2026-11-01', { hora_cadastro: '09:00:00' })];
		const { porItem } = pp.distribuir(itens, new Map([[1, 1]]));
		expect(porItem.get('2:1:0').atendimento).toBe('atende');
		expect(porItem.get('1:1:0').atendimento).toBe('sem');
	});
	test('estoque negativo ou ausente não atende nada', () => {
		const { porItem } = pp.distribuir([item(1, 1, 2, '2026-11-01'), item(1, 2, 2, '2026-11-01')], new Map([[1, -5]]));
		expect(porItem.get('1:1:0').atendimento).toBe('sem');
		expect(porItem.get('1:2:0').atendimento).toBe('sem');
	});
	test('pedido completo: o pedido que não cabe inteiro não segura estoque para os seguintes', () => {
		// Pedido 1 (mais antigo) precisa de A=5 e B=1, mas B não tem estoque: não fica completo e não consome os 5 de A
		const itens = [item(1, 1, 5, '2026-11-01'), item(1, 2, 1, '2026-11-01'), item(2, 1, 5, '2026-11-02')];
		const { porItem, completos } = pp.distribuir(itens, new Map([[1, 5], [2, 0]]));
		expect(completos.get(1)).toBe(false);
		expect(completos.get(2)).toBe(true);
		// Item a item, o pedido 1 (mais antigo) fica com os 5 de A
		expect(porItem.get('1:1:0').atendimento).toBe('atende');
		expect(porItem.get('2:1:0').atendimento).toBe('sem');
	});
});

describe('Produtos pendentes: consolidação e totais', () => {
	const linhas = [
		{ produto: 1, pedido: 10, cliente: 7, cliente_nome: 'Ana', vendedor: 1, vendedor_nome: 'Rui', transportadora: 0, transportadora_nome: '', filial: 1, empresa_nome: 'Matriz', pendente: 5, atendivel: 5, estoque: 7, custo_total: 50, data_cadastro: '2026-11-02', data_pedido: '2026-11-03' },
		{ produto: 1, pedido: 11, cliente: 8, cliente_nome: 'Beto', vendedor: 1, vendedor_nome: 'Rui', transportadora: 0, transportadora_nome: '', filial: 1, empresa_nome: 'Matriz', pendente: 4, atendivel: 2, estoque: 7, custo_total: 40, data_cadastro: '2026-11-01', data_pedido: '2026-11-05' },
		{ produto: 2, pedido: 11, cliente: 8, cliente_nome: 'Beto', vendedor: 1, vendedor_nome: 'Rui', transportadora: 0, transportadora_nome: '', filial: 1, empresa_nome: 'Matriz', pendente: 1, atendivel: 0, estoque: 0, custo_total: 3, data_cadastro: '2026-11-01', data_pedido: '2026-11-05' },
	];
	test('por produto: soma, contagem de pedidos e clientes e o atendimento do total', () => {
		const [a, b] = pp.consolidarPorProduto(linhas);
		expect(a).toMatchObject({ produto: 1, pendente: 9, atendivel: 7, custo_total: 90, pedido: null, pedidos_qtd: 2, cliente_nome: '2 clientes', vendedor_nome: 'Rui', atendimento: 'parcial', data_cadastro: '2026-11-01' });
		expect(b).toMatchObject({ produto: 2, pedido: 11, pedidos_qtd: 1, cliente_nome: 'Beto', atendimento: 'sem' });
	});
	test('totais: o estoque de cada produto conta uma vez e o custo é pendente × custo', () => {
		expect(pp.totais(linhas)).toEqual({ linhas: 3, produtos: 2, pendente: 10, atendivel: 7, custo_total: 93, estoque: 7 });
	});
	test('grupos: chave, nome e subtotal', () => {
		const comGrupo = linhas.map((l) => ({ ...l, ...pp.grupoDa(l, 'cliente') }));
		expect(comGrupo[0]).toMatchObject({ agrupamento: 'cliente:7', agrupamento_nome: '7 - Ana', agrupamento_ordem: '0Ana' });
		const g = pp.totaisPorGrupo(comGrupo);
		expect(g['cliente:8']).toMatchObject({ nome: '8 - Beto', linhas: 2, pendente: 5, estoque: 7 });
		expect(pp.grupoDa(linhas[0], 'produto')).toEqual({ agrupamento: '', agrupamento_nome: '' });
		expect(pp.grupoDa(linhas[0], 'pedido').agrupamento_nome).toBe('Pedido 10 · Ana');
	});
});
