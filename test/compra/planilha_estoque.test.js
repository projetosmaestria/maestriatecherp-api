/*
 * Testes da Planilha do estoque geral (services/estoque/planilha_estoque.js e controllers/compra/planilha_estoque.js),
 * sem banco: unidade exibida em todas as quantidades, valores pela unidade base, lucro das vendas (LBC/LBV), situação
 * do estoque pelo tipo escolhido, agrupamento com somas, custos só com 009.11, leitura dos filtros e filtros em memória.
 * Rodar: npx jest test/compra/planilha_estoque
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true), ehSupervisor: (s) => s === 'S' }));
jest.mock('../../utils/parametros_cliente', () => ({
	empresaDoLogin: jest.fn(async () => null), sistema: jest.fn(async () => ({})), livraria: jest.fn(async () => false),
}));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({ comum: { lerFiltros: jest.fn() }, estoqueReal: {} }));

const pe = require('../../services/estoque/planilha_estoque');
const planilha = require('../../controllers/compra/planilha_estoque');
const { ErroFiltro } = require('../../utils/filtro_avancado');

const produto = {
	unidade_base: 'UN', unidade_entrada: { sigla: 'CX', fator: 12 }, unidade_saida: { sigla: 'PC', fator: 2 },
	preco: 10, custo_medio: 4, ult_custo: 5, peso: 0.5, estoque_min: 24,
};
const quantidades = {
	estoque_atual: 120, estoque_geral: 144, estoque_real: 96, estoque_inventario: 100, a_receber: 24, pedidos_venda: 48,
	saldo_anterior: 100, entradas: 30, saidas: 10, venda_quantidade: 12,
};
const vendas = { venda_total: 200, venda_descontos: 20, venda_custo: 120 };

describe('números do produto', () => {
	test('quantidades na unidade de saída e valores pela unidade base', () => {
		const l = pe.numerosDoProduto(produto, quantidades, vendas, 'saida');
		expect(l.unidade).toBe('PC');
		expect(l.estoque_atual).toBe(60);
		expect(l.estoque_geral).toBe(72);
		expect(l.geral_menos_vendas).toBe(48); // (144 − 48) ÷ 2
		expect(l.saldo_mais_compras).toBe(60); // (96 + 24) ÷ 2
		expect(l.saldo_periodo).toBe(60); // (100 + 30 − 10) ÷ 2
		expect(l.estoque_min).toBe(12);
		expect(l.preco).toBe(20); // preço da unidade PC
		expect(l.valor_preco).toBe(1200); // 10 × 120 (não muda com a unidade)
		expect(l.valor_custo_medio_real).toBe(384); // 4 × 96
		expect(l.peso_estoque).toBe(60);
	});

	test('unidade base e produto sem a unidade padrão pedida', () => {
		expect(pe.numerosDoProduto(produto, quantidades, vendas, 'base').estoque_atual).toBe(120);
		const semEntrada = pe.numerosDoProduto({ ...produto, unidade_entrada: null }, quantidades, vendas, 'entrada');
		expect(semEntrada.unidade).toBe('UN');
		expect(semEntrada.estoque_atual).toBe(120);
		expect(pe.numerosDoProduto(produto, quantidades, vendas, 'entrada').estoque_atual).toBe(10);
	});

	test('LBC sobre o custo e LBV sobre a venda', () => {
		const l = pe.lucroDasVendas(vendas);
		expect(l.venda_liquida).toBe(180);
		expect(l.lucro_bruto).toBe(60);
		expect(l.lbc_perc).toBe(50); // 180 ÷ 120 − 1
		expect(l.lbv_perc).toBe(33.333); // 60 ÷ 180
		expect(pe.lucroDasVendas({}).lbc_perc).toBeNull();
		// Só devoluções: sem margem
		const dev = pe.lucroDasVendas({ venda_total: -240, venda_custo: -98.58 });
		expect([dev.lbc_perc, dev.lbv_perc]).toEqual([null, null]);
		expect(dev.lucro_bruto).toBe(-141.42);
	});

	test('situação pelo tipo de estoque escolhido', () => {
		const l = pe.numerosDoProduto(produto, { ...quantidades, estoque_real: -5, estoque_inventario: 0 }, vendas, 'base');
		expect(pe.entraNaSituacao(l, { estoque: 'positivo', tipo_estoque: 'atual' })).toBe(true);
		expect(pe.entraNaSituacao(l, { estoque: 'negativo', tipo_estoque: 'real' })).toBe(true);
		expect(pe.entraNaSituacao(l, { estoque: 'zerado', tipo_estoque: 'inventario' })).toBe(true);
		expect(pe.entraNaSituacao(l, { estoque: 'zerado', tipo_estoque: 'atual' })).toBe(false);
		expect(pe.situacao(0.00000001)).toBe('zerado');
	});
});

describe('agrupamento e custos', () => {
	const linhas = [
		{ ...pe.numerosDoProduto(produto, quantidades, vendas, 'base'), grupo: 1, grupo_nome: 'Fixadores', subgrupo: 2, subgrupo_nome: 'Parafusos' },
		{ ...pe.numerosDoProduto(produto, quantidades, vendas, 'base'), grupo: 1, grupo_nome: 'Fixadores', subgrupo: 0 },
		{ ...pe.numerosDoProduto(produto, { ...quantidades, estoque_atual: -1 }, vendas, 'base'), grupo: 0 },
	];

	test('resumo por grupo soma os produtos e recalcula o lucro', () => {
		const r = pe.resumoPorGrupo(linhas, 'grupo');
		expect(r).toHaveLength(2);
		const g = r.find((x) => x.chave === '1');
		expect(g.nome).toBe('Fixadores');
		expect(g.produtos).toBe(2);
		expect(g.estoque_atual).toBe(240);
		expect(g.lucro_bruto).toBe(120);
		expect(g.lbc_perc).toBe(50);
		expect(r.find((x) => x.chave === '0').nome).toBe('Sem grupo');
		expect(r.find((x) => x.chave === '0').negativos).toBe(1);
	});

	test('subgrupo vale dentro do grupo', () => {
		expect(pe.chaveDoGrupo(linhas[0], 'subgrupo')).toBe('1:2');
		expect(pe.chaveDoGrupo(linhas[1], 'subgrupo')).toBe('0');
		expect(pe.chaveDoGrupo(linhas[0], 'nenhum')).toBe('');
	});

	test('sem 009.11 os custos saem nulos e o preço continua', () => {
		const l = pe.semCustos(linhas[0]);
		expect(l.custo_medio).toBeNull();
		expect(l.valor_custo_medio).toBeNull();
		expect(l.lbc_perc).toBeNull();
		expect(l.preco).toBe(10);
		expect(l.venda_liquida).toBe(180);
	});
});

describe('filtros', () => {
	test('padrões e listas', () => {
		const f = planilha.lerFiltros({ setores: '1,2,x', tipos: '0,8,99', subgrupo: '1:2,abc', transacoes: '1:6,1-7', unidade: 'xx', agrupar: 'ncm' });
		expect(f.setores).toEqual([1, 2]);
		expect(f.tipos).toEqual([0, 8]);
		expect(f.subgrupo).toEqual(['1:2']);
		expect(f.transacoes).toEqual(['1:6']);
		expect(f.unidade).toBe('saida');
		expect(f.cadastro).toBe('todos');
		expect(f.agrupar).toBe('ncm');
		expect(f.data_inicial.slice(8)).toBe('01');
	});

	test('período invertido é trocado e acima de 10 anos dá 422', () => {
		const f = planilha.lerFiltros({ data_inicial: '2026-12-31', data_final: '2026-01-01' });
		expect([f.data_inicial, f.data_final]).toEqual(['2026-01-01', '2026-12-31']);
		expect(() => planilha.lerFiltros({ data_inicial: '2000-01-01', data_final: '2026-01-01' })).toThrow(ErroFiltro);
	});

	test('filtros em memória', () => {
		const base = pe.numerosDoProduto(produto, quantidades, vendas, 'base');
		const lista = [
			{ ...base, produto: 1, descricao: 'Parafuso sextavado', ativo: 'S', tipo: 8, grupo: 1, subgrupo: 2, marca: 3, categoria: 0, ult_fornecedor: 5, class_fiscal: 9, movimentou: 'S' },
			{ ...base, produto: 2, descricao: 'Porca', ativo: 'N', tipo: 0, grupo: 2, subgrupo: 0, marca: 0, categoria: 4, ult_fornecedor: 0, class_fiscal: 0, movimentou: 'N', estoque_atual: 0, situacao_atual: 'zerado' },
		];
		const f = (q) => planilha.filtrar(lista, planilha.lerFiltros(q)).map((l) => l.produto);
		expect(f({})).toEqual([1, 2]);
		expect(f({ cadastro: 'ativos' })).toEqual([1]);
		expect(f({ tipos: '0' })).toEqual([2]);
		expect(f({ subgrupo: '1:2' })).toEqual([1]);
		expect(f({ fornecedor: '5' })).toEqual([1]);
		expect(f({ somente_movimentados: 'S' })).toEqual([1]);
		expect(f({ estoque: 'zerado' })).toEqual([2]);
		expect(f({ texto: 'parafuso sext' })).toEqual([1]);
		expect(f({ codigos: '2' })).toEqual([2]);
	});

	test('ordem pela coluna e vazios no fim', () => {
		const lista = [{ produto: 1, estoque_atual: 5 }, { produto: 2, estoque_atual: null }, { produto: 3, estoque_atual: 9 }];
		const ordem = JSON.stringify([{ campo: 'estoque_atual', ordem: 'desc' }]);
		expect(planilha.ordenar(lista, { ordem }).map((l) => l.produto)).toEqual([3, 1, 2]);
	});
});

describe('movimentos do período por tipo (antigo relatório 056)', () => {
	test('cada tipo convertido pela unidade exibida e a linha fecha com o saldo do período', () => {
		const porTipo = { mov_faturamento: -8, mov_acerto: 4, mov_requisicao: -2, mov_transferencia: 6, mov_outros: 20 };
		const l = pe.numerosDoProduto(produto, { ...quantidades, ...porTipo }, vendas, 'saida');
		expect(l.mov_faturamento).toBe(-4);
		expect(l.mov_transferencia).toBe(3);
		expect(l.mov_producao).toBe(0);
		const soma = Object.keys(pe.MOVIMENTOS_POR_TIPO).reduce((t, k) => t + l[k], 0);
		expect(l.saldo_anterior + soma).toBeCloseTo(l.saldo_periodo, 7);
	});

	test('tipos sem repetição e todos somados no total', () => {
		const tipos = Object.values(pe.MOVIMENTOS_POR_TIPO).flatMap((t) => t.tipos || []);
		expect(new Set(tipos).size).toBe(tipos.length);
		expect(tipos).toEqual(expect.arrayContaining(['F', 'A', 'P', 'PED', 'Q', 'R', 'B', 'E', 'T', 'C', 'I']));
		for (const k of Object.keys(pe.MOVIMENTOS_POR_TIPO)) expect(pe.SOMAS).toContain(k);
	});
});
