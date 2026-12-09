/*
 * Testes do relatório Produtos sem movimentação (services/vendas/produtos_sem_movimento.js e
 * controllers/vendas/produtos_sem_movimento.js), sem banco: giro como no desktop com as correções de 02/12/2026
 * (unidade base, sem base, outras saídas fora do giro), período, filtros, permissão 1044.01, custos com 009.11,
 * setores das empresas liberadas e agrupamento com subtotais.
 * Rodar: npx jest test/vendas/produtos_sem_movimento
 */
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn(), escape: (v) => `'${v}'` }));
jest.mock('../../utils/banco_empresa', () => ({ prefixo: () => 'dp', banco: (sufixo) => `dp_${sufixo}`, config: () => '0', porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../utils/filiais_usuario', () => ({ condicao: jest.fn(async () => '') }));
jest.mock('../../utils/helper.util', () => ({ verificarPermissao: jest.fn(async () => true) }));
jest.mock('../../utils/parametros_cliente', () => ({
	empresaDoLogin: jest.fn(async () => null), sistema: jest.fn(async () => ({})), livraria: jest.fn(async () => false),
}));
jest.mock('../../controllers/compra/movimentacao_estoque', () => ({ comum: { lerFiltros: jest.fn() } }));

const principal = require('../../databases/sq_principal');
const helper = require('../../utils/helper.util');
const movimentacao = require('../../controllers/compra/movimentacao_estoque');
const psm = require('../../services/vendas/produtos_sem_movimento');
const controller = require('../../controllers/vendas/produtos_sem_movimento');
const filtros = require('../../controllers/vendas/produtos_sem_movimento_filtros');
const { ErroFiltro } = require('../../utils/filtro_avancado');

describe('Produtos sem movimentação: giro', () => {
	test('vendas × 100 ÷ (estoque anterior + compras), como no desktop', () => {
		expect(psm.giro({ anterior: 80, compras: 20, vendas: 5 })).toBe(5);
		expect(psm.giro({ anterior: 30, compras: 0, vendas: 10 })).toBe(33.33);
	});
	test('sem base: 0 sem venda e 100 com venda (o desktop dava 0 e listava como parado)', () => {
		expect(psm.giro({ anterior: 0, compras: 0, vendas: 0 })).toBe(0);
		expect(psm.giro({ anterior: -4, compras: 2, vendas: 3 })).toBe(100);
	});
	test('entra com giro até o mínimo; mínimo 0 = nenhuma venda', () => {
		expect(psm.entra({ giro: 10, estoque: 1 }, { giro_minimo: 10, estoque: 'todas' })).toBe(true);
		expect(psm.entra({ giro: 10.01, estoque: 1 }, { giro_minimo: 10, estoque: 'todas' })).toBe(false);
		expect(psm.entra({ giro: 0, estoque: 1 }, { giro_minimo: 0, estoque: 'todas' })).toBe(true);
		expect(psm.entra({ giro: 0.5, estoque: 1 }, { giro_minimo: 0, estoque: 'todas' })).toBe(false);
	});
	test('situação do estoque', () => {
		expect(psm.situacaoEstoque(2, 'positivo')).toBe(true);
		expect(psm.situacaoEstoque(0, 'zerado')).toBe(true);
		expect(psm.situacaoEstoque(0.0000001, 'zerado')).toBe(true);
		expect(psm.situacaoEstoque(-1, 'negativo')).toBe(true);
		expect(psm.situacaoEstoque(-1, 'positivo')).toBe(false);
	});
	test('dias sem venda, valor parado e período por dias', () => {
		expect(psm.diasSemVenda('2026-11-02', '2026-12-02')).toBe(30);
		expect(psm.diasSemVenda('', '2026-12-02')).toBeNull();
		expect(psm.dataInicialPorDias('2026-06-30', 30)).toBe('2026-06-01');
		const n = psm.numerosDoProduto({ anterior: 10, compras: 0, vendas: 0, outras_saidas: 3 }, -2, 5, '2026-12-02');
		expect(n.valor_parado).toBe(0); // estoque negativo não para dinheiro
		expect(n.outras_saidas).toBe(3);
		expect(n.giro).toBe(0); // outras saídas não entram no giro (decisão 3b)
	});
	test('agrupamento: subgrupo dentro do grupo, "Sem ..." no fim e subtotais', () => {
		const a = { produto: 1, grupo: 2, grupo_nome: 'Ferragens', subgrupo: 3, subgrupo_nome: 'Parafusos', estoque: 4, valor_parado: 10 };
		const b = { produto: 2, grupo: 0, subgrupo: 0, estoque: 1, valor_parado: 2.5 };
		const ga = psm.grupoDa(a, 'subgrupo');
		const gb = psm.grupoDa(b, 'subgrupo');
		expect(ga.agrupamento).toBe('2:3');
		expect(ga.agrupamento_nome).toBe('Ferragens › Parafusos');
		expect(gb.agrupamento_nome).toBe('Sem subgrupo');
		expect(ga.agrupamento_ordem < gb.agrupamento_ordem).toBe(true);
		const grupos = psm.totaisPorGrupo([{ ...a, ...ga }, { ...b, ...gb }]);
		expect(grupos['2:3']).toEqual({ nome: 'Ferragens › Parafusos', produtos: 1, estoque: 4, valor_parado: 10 });
		expect(psm.totais([a, b])).toEqual({ produtos: 2, estoque: 5, valor_parado: 12.5 });
	});
});

describe('Produtos sem movimentação: filtros', () => {
	test('padrões: 30 dias até hoje, giro 10%, ativos, sem agrupamento', () => {
		const f = controller.lerFiltros({ data_final: '2026-12-02' });
		expect(f).toMatchObject({ data_inicial: '2026-11-03', data_final: '2026-12-02', dias: 30, giro_minimo: 10, cadastro: 'ativos', estoque: 'todas', agrupar: 'nenhum' });
	});
	test('data inicial editável e invertida volta à ordem', () => {
		const f = controller.lerFiltros({ data_inicial: '2026-12-10', data_final: '2026-12-01' });
		expect([f.data_inicial, f.data_final, f.dias]).toEqual(['2026-12-01', '2026-12-10', 10]);
	});
	test('giro mínimo fora de 0 a 100 é recusado (422)', () => {
		expect(() => controller.lerFiltros({ giro_minimo: '101' })).toThrow(ErroFiltro);
		expect(() => controller.lerFiltros({ giro_minimo: '-1' })).toThrow(ErroFiltro);
		expect(controller.lerFiltros({ giro_minimo: '2,5' }).giro_minimo).toBe(2.5);
		expect(controller.lerFiltros({ giro_minimo: '0' }).giro_minimo).toBe(0);
	});
	test('filtrar: cadastro, marca, subgrupo, texto sem acento e giro', () => {
		const base = { ativo: 'S', marca: 1, grupo: 2, subgrupo: 3, giro: 0, estoque: 1 };
		const linhas = [
			{ ...base, produto: 1, descricao: 'Pá de jardim' },
			{ ...base, produto: 2, descricao: 'Inativo', ativo: 'N' },
			{ ...base, produto: 3, descricao: 'Outra marca', marca: 9 },
			{ ...base, produto: 4, descricao: 'Vende bem', giro: 50 },
		];
		const f = controller.lerFiltros({ marca: '1', subgrupo: '2:3', texto: 'pa jard' });
		expect(controller.filtrar(linhas, f).map((l) => l.produto)).toEqual([1]);
		expect(controller.filtrar(linhas, controller.lerFiltros({ cadastro: 'todos', giro_minimo: '100' })).map((l) => l.produto)).toEqual([1, 2, 3, 4]);
	});
	test('catálogos: campos e colunas alinhados, custos com 009.11', () => {
		const colunas = filtros.colunas();
		expect(colunas.valor_parado.permissao).toBe('009.11');
		expect(filtros.campos().valor_parado.permissao).toBe('009.11');
		for (const c of Object.values(colunas)) expect(typeof c.dado).toBe('string');
		expect(filtros.ORDENS().has('giro')).toBe(true);
	});
});

describe('Produtos sem movimentação: GET /produtos_sem_movimento', () => {
	const resposta = () => {
		const res = { statusCode: 200, corpo: null };
		res.status = (c) => { res.statusCode = c; return res; };
		res.json = (c) => { res.corpo = c; return res; };
		return res;
	};
	let chamadas = [];
	beforeEach(() => {
		chamadas = [];
		jest.clearAllMocks();
		helper.verificarPermissao.mockImplementation(async () => true);
		movimentacao.comum.lerFiltros.mockImplementation(async () => ({ setores: [5] }));
		principal.query.mockImplementation(async (sql, opcoes = {}) => {
			chamadas.push({ sql, repl: opcoes.replacements || {} });
			if (/FROM dp_principal\.setores s/.test(sql)) return [{ codigo: 5, nome: 'Loja', filial: 1, empresa: 'Matriz' }];
			if (/FROM dp_publico\.cad_prod P/.test(sql)) {
				return [
					{ codigo: 1, descricao: 'Parado', ativo: 'S', grupo: 1, grupo_nome: 'Geral', marca: 0, custo_medio: 2, ult_custo: 3, unidade: 'UN' },
					{ codigo: 2, descricao: 'Vendido', ativo: 'S', grupo: 1, grupo_nome: 'Geral', marca: 0, custo_medio: 1, ult_custo: 1, unidade: 'UN' },
				];
			}
			if (/outras_saidas/.test(sql)) return [{ produto: 1, anterior: 10, outras_saidas: 4 }, { produto: 2, anterior: 10, outras_saidas: 0 }];
			if (/ult_venda/.test(sql)) return [{ produto: 2, vendas: 8, compras: 0, ult_venda: '2026-12-01', ult_compra: null }];
			if (/prod_setor/.test(sql)) return [{ produto: 1, qtd: 6 }, { produto: 2, qtd: 2 }];
			return [];
		});
	});

	test('lista só os parados, com os setores liberados e o valor parado', async () => {
		const res = resposta();
		await controller.index({ userId: 77, query: { data_final: '2026-12-02', filial: '1' } }, res);
		expect(res.statusCode).toBe(200);
		expect(movimentacao.comum.lerFiltros).toHaveBeenCalledWith({ filial: 1, setor: 0 }, 77);
		expect(res.corpo.total).toBe(1);
		expect(res.corpo.data[0]).toMatchObject({ produto: 1, anterior: 10, vendas: 0, outras_saidas: 4, estoque: 6, giro: 0, valor_parado: 12 });
		expect(res.corpo.totais).toEqual({ produtos: 1, estoque: 6, valor_parado: 12 });
		const mov = chamadas.find((c) => /outras_saidas/.test(c.sql));
		expect(mov.repl.setores).toEqual([5]);
	});

	test('sem 1044.01 responde 403 com o caminho', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '1044.01');
		const res = resposta();
		await controller.index({ userId: 78, query: {} }, res);
		expect(res.statusCode).toBe(403);
		expect(res.corpo.message).toContain('1044.01');
	});

	test('sem 009.11 não devolve custos nem valor parado', async () => {
		helper.verificarPermissao.mockImplementation(async (codigo) => codigo !== '009.11');
		const res = resposta();
		await controller.index({ userId: 79, query: { data_final: '2026-12-02' } }, res);
		expect(res.corpo.data[0]).toMatchObject({ custo_medio: null, ult_custo: null, valor_parado: null });
		expect(res.corpo.totais.valor_parado).toBeNull();
	});

	test('sem setor liberado não soma movimento nenhum', async () => {
		movimentacao.comum.lerFiltros.mockImplementation(async () => ({ setores: [] }));
		const res = resposta();
		await controller.index({ userId: 80, query: { data_final: '2026-12-02', giro_minimo: '100' } }, res);
		expect(chamadas.some((c) => /mvto_produtos/.test(c.sql))).toBe(false);
		expect(res.corpo.data.every((l) => l.estoque === 0 && l.vendas === 0)).toBe(true);
	});

	test('giro mínimo inválido responde 422', async () => {
		const res = resposta();
		await controller.index({ userId: 81, query: { giro_minimo: 'abc' } }, res);
		expect(res.statusCode).toBe(422);
	});
});
