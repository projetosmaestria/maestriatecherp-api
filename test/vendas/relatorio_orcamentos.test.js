/*
 * Testes do relatório de orçamentos/OS/pedidos (services/vendas/relatorio_orcamentos.js), sem banco: opções, filtros
 * próprios do relatório, margem como o desktop (u_relatorioOrcamentos.pas 2654-2698) e agrupamento com subtotais.
 * Rodar: npx jest test/vendas/relatorio_orcamentos
 */
const r = require('../../services/vendas/relatorio_orcamentos');

describe('opções', () => {
	test('padrões: analítico, sem grupo, razão social, validade e ordem pelo código', () => {
		const o = r.opcoes({});
		expect(o).toMatchObject({ tipo: 'analitico', agrupar: 'nenhum', exibir_nome: 'razao', data_exibir: 'validade', ordem: 'codigo', itens: '', margem: false });
		expect(o.exibir_produtos).toBe(false);
	});
	test('valores desconhecidos voltam ao padrão e códigos só com dígitos', () => {
		const o = r.opcoes({ tipo: 'xx', agrupar: 'cidade', ordem: 'drop', produto: '12a', grupo: '-3', itens: 'outro' });
		expect(o.tipo).toBe('analitico');
		expect(o.agrupar).toBe('nenhum');
		expect(o.ordem).toBe('codigo');
		expect(o.produto).toBe(12);
		expect(o.grupo).toBe(3);
		expect(o.itens).toBe('');
	});
	test('sintético sem grupo agrupa por cliente e não exibe itens', () => {
		const o = r.opcoes({ tipo: 'sintetico', exibir_produtos: 'S', exibir_servicos: '1' });
		expect(o.agrupar).toBe('cliente');
		expect(o.exibir_produtos).toBe(false);
		expect(o.exibir_servicos).toBe(false);
	});
});

describe('condições', () => {
	test('sem filtros próprios, nenhuma condição', () => {
		expect(r.condicoes(r.opcoes({}), { pub: 'x_publico', pri: 'x_principal' })).toEqual({ filtros: [], valores: {} });
	});
	test('cabeçalho e itens viram condições parametrizadas', () => {
		const c = r.condicoes(r.opcoes({ transportadora: '5', centro_custo: '2', tipo_pedido: '7', destacados: 'S', pronta_entrega: 'S', produto: '10', grupo: '4', itens: 'nao_faturados' }), { pub: 'x_publico', pri: 'x_principal' });
		expect(c.valores).toEqual({ relTransp: 5, relCentro: 2, relTipoPedido: 7, relProduto: 10, relGrupo: 4 });
		expect(c.filtros).toContain("c.DESTACAR = 'S'");
		expect(c.filtros).toContain("c.PRONTA_ENTREGA = 'S'");
		const itens = c.filtros.find((f) => f.startsWith('EXISTS'));
		expect(itens).toContain('x_principal.pro_orca po');
		expect(itens).toContain('po.PRODUTO = :relProduto');
		expect(itens).toContain('rp.GRUPO = :relGrupo');
		expect(itens).toContain('po.QTDE_FATURADA < po.QUANTIDADE');
	});
	test('itens: as quatro opções do desktop', () => {
		expect(r.condicaoItens('faturados')).toBe('po.QTDE_FATURADA > 0');
		expect(r.condicaoItens('separados', 'x')).toBe('x.QTDE_SEPARADA > 0');
		expect(r.condicaoItens('nao_separados')).toBe('po.QTDE_SEPARADA < po.QUANTIDADE');
		expect(r.condicaoItens('')).toBe('');
	});
});

describe('margem', () => {
	test('(produtos + serviços − descontos) − custo, % sobre o líquido', () => {
		const m = r.margem({ total_produtos: 1000, total_servicos: 200, desc_prod: 100, desc_serv: 0, custo_produtos: 600, custo_servicos: 50 });
		expect(m).toEqual({ liquido: 1100, custo: 650, margem: 450, margem_perc: 40.91 });
	});
	test('sem custo a margem fica cheia e sem líquido o % é zero', () => {
		expect(r.margem({ total_produtos: 100 }).margem_perc).toBe(100);
		expect(r.margem({}).margem_perc).toBe(0);
	});
});

describe('agrupamento', () => {
	const base = (x) => ({ total_produtos: 0, total_servicos: 0, desc_prod: 0, desc_serv: 0, total_geral: 0, liquido: 0, custo: 0, margem: 0, ...x });
	const registros = [
		base({ cliente_codigo: 1, cliente_exibir: 'Ana', total_produtos: 100, total_geral: 100, liquido: 100, custo: 60, margem: 40 }),
		base({ cliente_codigo: 1, cliente_exibir: 'Ana', total_produtos: 50, desc_prod: 10, total_geral: 40, liquido: 40, custo: 20, margem: 20 }),
		base({ cliente_codigo: 2, cliente_exibir: 'Bruno', total_servicos: 80, total_geral: 80, liquido: 80, custo: 0, margem: 80 }),
	];
	test('subtotais por cliente e total geral', () => {
		const { grupos, total } = r.agrupar(registros, 'cliente');
		expect(grupos.map((g) => [g.rotulo, g.quantidade, g.total_geral, g.descontos])).toEqual([['Ana', 2, 140, 10], ['Bruno', 1, 80, 0]]);
		expect(grupos[0].margem_perc).toBe(42.86);
		expect(total).toMatchObject({ quantidade: 3, total_geral: 220, custo: 80, margem: 140 });
	});
	test('sem grupo, só o total', () => {
		const { grupos, total } = r.agrupar(registros, 'nenhum');
		expect(grupos).toEqual([]);
		expect(total.quantidade).toBe(3);
	});
	test('rótulos dos grupos sem valor', () => {
		expect(r.grupoDo({ status_codigo: 0 }, 'status')[1]).toBe('(sem status)');
		expect(r.grupoDo({ filial: 2, empresa: 'Loja' }, 'empresa')[1]).toBe('2 - Loja');
	});
	test('ordem: grupo primeiro', () => {
		expect(r.ordemSql(r.opcoes({ agrupar: 'vendedor', ordem: 'total' }), 'c.DATA_CADASTRO')).toBe('vendedor_nome, c.TOTAL_GERAL DESC, c.CODIGO');
		expect(r.ordemSql(r.opcoes({ ordem: 'data' }), 'c.DATA_CADASTRO')).toBe('c.DATA_CADASTRO, c.CODIGO');
	});
});

describe('nome do cliente', () => {
	const c = { cliente_codigo: 9, cliente_nome: 'Comercial Silva Ltda', cliente_apelido: 'Silva' };
	test('quatro formas do desktop', () => {
		expect(r.nomeCliente(c, 'razao')).toBe('Comercial Silva Ltda');
		expect(r.nomeCliente(c, 'fantasia')).toBe('Silva');
		expect(r.nomeCliente(c, 'razao_fantasia')).toBe('Comercial Silva Ltda / Silva');
		expect(r.nomeCliente(c, 'fantasia_razao')).toBe('Silva / Comercial Silva Ltda');
		expect(r.nomeCliente({ cliente_codigo: 9, cliente_nome: 'X' }, 'fantasia')).toBe('X');
	});
});

describe('ordens de serviço: agrupar por estado e por tipo de OS', () => {
	test('tipo de OS só no relatório de OS; estado em todos', () => {
		expect(r.opcoes({ agrupar: 'tipo_os' }).agrupar).toBe('nenhum');
		expect(r.opcoes({ tela: 'pedidos', agrupar: 'tipo_os' }).agrupar).toBe('nenhum');
		expect(r.opcoes({ tela: 'os', agrupar: 'tipo_os' }).agrupar).toBe('tipo_os');
		expect(r.opcoes({ agrupar: 'estado', tipo: 'sintetico' }).agrupar).toBe('estado');
	});
	test('subtotais por estado e por tipo de OS, com rótulo para o que não foi informado', () => {
		const linha = (x) => ({ total_produtos: 0, total_servicos: 0, desc_prod: 0, desc_serv: 0, total_geral: 0, liquido: 0, custo: 0, margem: 0, ...x });
		const registros = [
			linha({ cliente_uf: 'PR', tipo_os_codigo: 1, tipo_os_nome: 'Instalação', total_geral: 100 }),
			linha({ cliente_uf: 'PR', tipo_os_codigo: 2, tipo_os_nome: 'Visita técnica', total_geral: 50 }),
			linha({ cliente_uf: '', tipo_os_codigo: 0, tipo_os_nome: null, total_geral: 30 }),
		];
		const resumo = (como) => r.agrupar(registros, como).grupos.map((g) => [g.rotulo, g.total_geral]);
		expect(resumo('estado')).toEqual(expect.arrayContaining([['PR', 150], ['(sem estado)', 30]]));
		expect(resumo('estado')).toHaveLength(2);
		expect(resumo('tipo_os')).toEqual(expect.arrayContaining([['Instalação', 100], ['Visita técnica', 50], ['(sem tipo de OS)', 30]]));
	});
	test('a consulta sai ordenada pelo grupo', () => {
		expect(r.ordemSql(r.opcoes({ agrupar: 'estado' }), 'c.DATA_CADASTRO')).toMatch(/^COALESCE\(cliente_uf, ''\)/);
		expect(r.ordemSql(r.opcoes({ tela: 'os', agrupar: 'tipo_os' }), 'c.DATA_CADASTRO')).toMatch(/^COALESCE\(tipo_os_nome, ''\)/);
	});
});
