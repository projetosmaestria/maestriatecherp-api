/*
 * Testes do bloco de preços do cadastro de produtos (services/precos/produto.js), sem banco. Rodar: npx jest test/precos
 * Fórmulas conferidas com o desktop: UCalculadorPrecosProduto.pas (calcularPrecosNormal, setValorPrecoDeVenda,
 * setPercentualMargemLucroLBV/LBC) e CadProdutos.pas (controlaPercentualMargemLucro, GravaProdTabPrecos).
 */
const reajuste = require('../../services/precos/reajuste');
const produto = require('../../services/precos/produto');

const linha = (x) => ({
	CODIGO: x.tabela * 100, TABELA: x.tabela, TAB_DESCRICAO: `Tabela ${x.tabela}`, PRECO: 0, LBV: 0, LBC: 0, PROMOCAO: 0, VALID_PROM: '1899-12-30',
	AJUSTE_PELO_CUSTO_MEDIO: 'TABELA_PRECO', AJUSTE_CUSTO: 'P', AJUSTE_DESC: 'V', TABELA_BASE_ID: 0, TIPO_REAJUSTE: 'PERCENTUAL',
	VALOR_REAJUSTE: 0, PERCENTUAL_REAJUSTE: 0, PERC_MARGEM_ADICIONAL_VENDA: 0, PROMOCIONAL_MARCADO: 'N', PRECO_MINIMO: 0, ...x,
});
const contexto = (linhas, { custo = 60, composicao = {}, descontos = [] } = {}) => ({
	produto: { codigo: 7, descricao: 'Produto', custo, ultCusto: 55, indexado: false }, indice: 0, casas: 7, linhas, composicao, descontos,
});
const UNIDADES = [{ item: 1, sigla: 'UN', fator_val: 1, padr_sai: 'S' }, { item: 2, sigla: 'CX', fator_val: 12, padr_sai: 'N' }];
const DESCONTOS = [{ TABELA: 1, UNIDADE: 1, PERC: 10, VALOR: 10 }, { TABELA: 1, UNIDADE: 2, PERC: 5, VALOR: 60 }];

describe('estado do bloco de preços', () => {
	const ctx = contexto([linha({ tabela: 1, PRECO: 100, LBV: 40, LBC: 66.6666667 })], { descontos: DESCONTOS });
	const e = produto.estado(ctx, { tabela: 1, unidades: UNIDADES });

	test('preço na unidade de fator 1 e desconto de cada unidade', () => {
		expect(e).toMatchObject({ preco: 100, custo: 60, lbv: 40, modo: 'VENDA', ajusteProduto: 'TABELA_PRECO', regra: 'PRECO', temComposicao: false });
		expect(e.unidades.map((u) => [u.sigla, u.base, u.perc, u.valor])).toEqual([['UN', true, 10, 10], ['CX', false, 5, 60]]);
		expect(produto.estado(ctx, { tabela: 9, unidades: UNIDADES })).toBeNull();
	});

	test('demonstrativo: custo + margem adicional + lucro = preço; desconto e preço mínimo da unidade base', () => {
		const d = produto.demonstrativo(e);
		expect(d.custo + d.margem_adicional.valor + d.lucro.valor).toBeCloseTo(100, 6);
		expect(d.lucro.lbv).toBe(40);
		expect(d.desconto).toEqual({ perc: 10, valor: 10 });
		expect(d.preco_minimo).toBe(90);
		expect(d.ponto_equilibrio).toBe(60);
		expect(d.unidades[1]).toMatchObject({ sigla: 'CX', preco: 1200, desconto_valor: 60, preco_minimo: 1140 });
	});
});

describe('edições como o desktop', () => {
	const ctx = contexto([linha({ tabela: 1, PRECO: 100, LBV: 40, LBC: 66.6666667 })], { descontos: DESCONTOS });
	const i = produto.estado(ctx, { tabela: 1, unidades: UNIDADES });

	test('digitar o preço recalcula LBV e LBC (setValorPrecoDeVenda); o desconto mantém o % (regra V)', () => {
		const f = produto.aplicar(i, [{ campo: 'preco', valor: 120 }]);
		expect(f.preco).toBe(120);
		expect(f.lbv).toBeCloseTo(50, 7);
		expect(f.lbc).toBeCloseTo(100, 7);
		expect(f.unidades[0]).toMatchObject({ perc: 10, valor: 12 });
		expect(f.unidades[1].valor).toBeCloseTo(72, 5);
		expect(f.precoMinimo).toBeCloseTo(108, 7);
		expect(produto.alterados(i, f)).toEqual(expect.arrayContaining(['preco', 'lbv']));
	});

	test('digitar o LBV ou o LBC equivalente dá o mesmo preço (sobre a venda)', () => {
		const a = produto.aplicar(i, [{ campo: 'lbv', valor: 50 }]);
		const b = produto.aplicar(i, [{ campo: 'lbc', valor: 100 }]);
		expect(a.preco).toBeCloseTo(120, 7);
		expect(b.preco).toBeCloseTo(120, 7);
		expect(b.lbv).toBeCloseTo(50, 7);
	});

	test('LBV mais margem adicional fica em até 99% (controlaPercentualMargemLucro)', () => {
		const f = produto.aplicar(i, [{ campo: 'lbv', valor: 150 }]);
		expect(f.lbv).toBe(99);
		expect(f.preco).toBeCloseTo(6000, 4);
		expect(f.avisos.join(' ')).toMatch(/99%/);
	});

	test('margem adicional digitada mantém o LBV e muda o preço; com composição de margens fica bloqueada', () => {
		const f = produto.aplicar(i, [{ campo: 'margem_adicional', valor: 10 }]);
		expect(f.lbv).toBe(40);
		expect(f.preco).toBeCloseTo(120, 7);
		expect(f.margemAlterada).toBe(true);
		const comComp = produto.estado(contexto([linha({ tabela: 1, PRECO: 100, LBV: 30 })], { composicao: { 1: 10 } }), { tabela: 1, unidades: UNIDADES });
		const g = produto.aplicar(comComp, [{ campo: 'margem_adicional', valor: 20 }]);
		expect(g.comp).toBe(10);
		expect(g.avisos.join(' ')).toMatch(/Margem adicional/);
	});

	test('modo "sobre o custo": margem adicional somada ao custo e lucro sobre (custo + margem)', () => {
		const ctx2 = contexto([linha({ tabela: 1, PRECO: 100, LBV: 30, PERC_MARGEM_ADICIONAL_VENDA: 10 })]);
		const venda = produto.aplicar(produto.estado(ctx2, { tabela: 1, unidades: UNIDADES }), [{ campo: 'lbc', valor: 50 }]);
		const custo = produto.aplicar(produto.estado(ctx2, { tabela: 1, unidades: UNIDADES, modo: 'CUSTO' }), [{ campo: 'lbc', valor: 50 }]);
		// custo 60; margem adicional 10% sobre a venda = 11,111% sobre o custo = 6,6667; lucro 50% de 66,6667 = 33,3333
		expect(custo.preco).toBeCloseTo(100, 4);
		expect(venda.preco).toBeCloseTo(60 / (100 - (33.3333333 + 10)) * 100, 3);
		const d = produto.demonstrativo(custo);
		expect(d.margem_adicional.valor).toBeCloseTo(6.6666667, 6);
		expect(d.lucro.valor).toBeCloseTo(33.3333333, 6);
		// sem margem adicional os dois modos dão o mesmo preço
		const semMargem = contexto([linha({ tabela: 1, PRECO: 100, LBV: 40 })]);
		const v = produto.aplicar(produto.estado(semMargem, { tabela: 1, unidades: UNIDADES }), [{ campo: 'lbv', valor: 25 }]);
		const c = produto.aplicar(produto.estado(semMargem, { tabela: 1, unidades: UNIDADES, modo: 'CUSTO' }), [{ campo: 'lbv', valor: 25 }]);
		expect(c.preco).toBeCloseTo(v.preco, 6);
		expect(v.preco).toBeCloseTo(80, 6);
	});

	test('sem custo médio não há cálculo pela margem (validaCalculos): só o preço muda', () => {
		const semCusto = produto.estado(contexto([linha({ tabela: 1, PRECO: 0, LBV: 0 })], { custo: 0 }), { tabela: 1, unidades: UNIDADES });
		const f = produto.aplicar(semCusto, [{ campo: 'lbv', valor: 30 }, { campo: 'preco', valor: 50 }]);
		expect(f.preco).toBe(50);
		expect(f.lbv).toBe(0);
		expect(f.avisos.join(' ')).toMatch(/Sem custo/);
	});

	test('desconto em R$ da caixa: o % é sobre o preço da caixa (preço × fator de valor)', () => {
		const f = produto.aplicar(i, [{ campo: 'desconto_valor', unidade: 2, valor: 120 }]);
		expect(f.unidades[1]).toMatchObject({ perc: 10, valor: 120, alterado: true });
		expect(f.unidades[0].alterado).toBe(false);
		expect(produto.alterados(i, f)).toEqual(['desconto']);
		expect(f.precoMinimo).toBeUndefined();
		const g = produto.aplicar(i, [{ campo: 'desconto_perc', unidade: 1, valor: 20 }]);
		expect(g.precoMinimo).toBe(80);
	});

	test('promoção: valor liga a promoção; sem validade vale por tempo indeterminado', () => {
		const f = produto.aplicar(i, [{ campo: 'promocao', valor: 90 }]);
		expect(f.promocional).toBe(true);
		expect(f.promocionalAlterado).toBe(true);
		const d = produto.demonstrativo(f);
		expect(d.promocao).toMatchObject({ ativa: true, valor: 90, indeterminada: true });
		expect(d.promocao.lbv).toBeCloseTo(33.3333333, 6);
		const g = produto.aplicar(i, [{ campo: 'promocao', valor: 90 }, { campo: 'validade_promocao', valor: '2026-12-31' }]);
		expect(produto.demonstrativo(g).promocao.indeterminada).toBe(false);
	});

	test('regra pelo custo médio do produto e repasse ao plano de gravação', () => {
		const f = produto.aplicar(i, [{ campo: 'ajuste_custo', valor: 'LUCRO_BRUTO' }, { campo: 'preco', valor: 110 }, { campo: 'promocao', valor: 95 }]);
		expect(f.regra).toBe('LUCRO');
		const plano = reajuste.planejar(ctx, i, f, { dependentes: true });
		const n = plano.novas.find((x) => x.tabela === 1);
		expect(n).toMatchObject({ ajusteCusto: 'LUCRO_BRUTO', promocional: true, alterou: true });
		expect(n.precoMinimo).toBeCloseTo(99, 7);
		expect(n.depois.preco).toBe(110);
		expect(n.promo.promocao).toBe(95);
		// valor inválido é ignorado
		expect(produto.aplicar(i, [{ campo: 'ajuste_custo', valor: 'X' }]).ajusteProduto).toBe('TABELA_PRECO');
	});

	test('tabela dependente acompanha o preço novo da base', () => {
		const ctx3 = contexto([linha({ tabela: 1, PRECO: 100, LBV: 40 }), linha({ tabela: 2, PRECO: 110, LBV: 45, TABELA_BASE_ID: 1, PERCENTUAL_REAJUSTE: 10 })]);
		const i3 = produto.estado(ctx3, { tabela: 1, unidades: UNIDADES });
		const f3 = produto.aplicar(i3, [{ campo: 'preco', valor: 200 }]);
		const plano = reajuste.planejar(ctx3, i3, f3, { dependentes: true });
		expect(plano.novas.find((x) => x.tabela === 2).depois.preco).toBeCloseTo(220, 6);
	});

	test('linha virtual de tabela sem preço do produto', () => {
		const v = produto.linhaVirtual({ CODIGO: 5, DESCRICAO: 'Nova', AJUSTE_CUSTO: 'L', AJUSTE_DESC: 'P', TABELA_BASE_ID: null });
		const e = produto.estado(contexto([v]), { tabela: 5, unidades: UNIDADES });
		expect(e).toMatchObject({ virtual: true, preco: 0, ajusteTabela: 'L', regra: 'LUCRO', ajusteDesc: 'P' });
	});
});
