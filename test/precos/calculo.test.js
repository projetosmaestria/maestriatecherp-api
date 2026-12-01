/*
 * Testes do serviço único de preços (services/precos/calculo.js e o recálculo puro de tabelas.recalcular).
 * Sem banco: os casos dourados são valores reais da base engepad (tabela 1, regra PRECO_VENDA, composição 0,
 * DECIMAL_PROD_UNIT = 7). Rodar: npx jest test/precos
 */
const calculo = require('../../services/precos/calculo');
const tabelas = require('../../services/precos/tabelas');
const bloqueio = require('../../services/precos/bloqueio');
const custoMedio = require('../../services/precos/custo_medio');

const r7 = (v) => calculo.arredondar(v, 7);

describe('casos dourados (engepad)', () => {
	const casos = [
		[2069, 218.6955034, 75.49, 892.2705158],
		[2074, 16244.6933807, 76.73, 69809.5976824],
		[2170, 18726.3823961, 63.88, 51844.9125029],
		[2203, 16244.6933807, 49.29, 32034.4969053],
	];
	test.each(casos)('produto %i: custo %d, LBV %d → preço %d', (_, custo, lbv, preco) => {
		const calculado = calculo.corrigirArredondamento(calculo.precoPelaMargem(custo, lbv, 0), 7);
		expect(Math.abs(r7(calculado) - preco)).toBeLessThanOrEqual(0.0000002);
		// e o LBV pelo preço volta ao LBV da tabela
		expect(calculo.lbvPeloPreco(preco, custo, 0)).toBeCloseTo(lbv, 4);
	});
});

describe('composição da margem', () => {
	test('percentual próprio do produto vale sobre o da margem', () => {
		expect(calculo.composicao([{ perc: 5, percentual: 0 }, { perc: 3, percentual: 2.5 }, { perc: 1, percentual: null }])).toBeCloseTo(8.5, 10);
	});
	test('preço com composição: custo 60, LBV 30, margem 10 → 100', () => {
		expect(calculo.precoPelaMargem(60, 30, 10)).toBeCloseTo(100, 10);
	});
	test('LBV pelo preço desconta a composição', () => {
		expect(calculo.lbvPeloPreco(100, 60, 10)).toBeCloseTo(30, 10);
		expect(calculo.lbvPeloPreco(0, 60, 10)).toBe(-10);
	});
	test('margem total ≥ 100% não gera preço (C4: sempre definido)', () => {
		expect(calculo.precoPelaMargem(60, 90, 10)).toBe(0);
		expect(calculo.precoPelaMargem(60, 95, 10)).toBe(0);
	});
});

describe('LBC, ponto de equilíbrio e índice', () => {
	test('LBC pelo LBV e volta', () => {
		const lbc = calculo.lbcPeloLbv(60, 40);
		expect(lbc).toBeCloseTo(66.6666667, 6);
		expect(calculo.lbvPeloLbc(60, lbc)).toBeCloseTo(40, 8);
		expect(calculo.lbcPeloLbv(0, 40)).toBe(0);
	});
	test('ponto de equilíbrio pela margem adicional (C3)', () => {
		expect(calculo.pontoEquilibrio(90, 10)).toBeCloseTo(100, 10);
		expect(calculo.pontoEquilibrio(90, 0)).toBe(90);
		expect(calculo.pontoEquilibrio(90, 100)).toBe(90);
	});
	test('índice: produto indexado multiplica e divide', () => {
		expect(calculo.aplicarIndice(10, 5.5, true)).toBeCloseTo(55, 10);
		expect(calculo.aplicarIndice(55, 5.5, true, 'remover')).toBeCloseTo(10, 10);
		expect(calculo.aplicarIndice(10, 5.5, false)).toBe(10);
		expect(calculo.aplicarIndice(10, 0, true)).toBe(10);
	});
});

describe('arredondamento (C1)', () => {
	test('até 3 casas: 2 casas', () => {
		expect(calculo.corrigirArredondamento(10.006, 2)).toBe(10.01);
		expect(calculo.corrigirArredondamento(1.005, 3)).toBe(1.01);
	});
	test('mais de 3 casas: quase redondo vira 2 casas, o resto fica com as casas da empresa', () => {
		expect(calculo.corrigirArredondamento(10.0000004, 7)).toBe(10);
		expect(calculo.corrigirArredondamento(10.0004, 7)).toBe(10);
		expect(calculo.corrigirArredondamento(892.27051583, 7)).toBe(892.2705158);
	});
	test('arredondar sem erro de ponto flutuante', () => {
		expect(calculo.arredondar(1.005, 2)).toBe(1.01);
		expect(calculo.arredondar(-1.005, 2)).toBe(-1.01);
	});
});

describe('desconto máximo por unidade (C2)', () => {
	test('unidade CEM (fator 0,01, produto 8458): preço da unidade = preço × fator', () => {
		const d = calculo.descontoMaximo({ preco: 3.5, fatorVal: 0.01, perc: 10, valor: 0, ajuste: 'V' });
		expect(d.precoUnidade).toBeCloseTo(0.035, 10);
		expect(d.valor).toBeCloseTo(0.0035, 10);
	});
	test('ajuste pelo percentual mantém o valor', () => {
		const d = calculo.descontoMaximo({ preco: 200, fatorVal: 1, perc: 0, valor: 20, ajuste: 'P' });
		expect(d.perc).toBe(10);
		expect(d.valor).toBe(20);
	});
	test('unidade sem cadastro usa fator 1 e percentual fica entre 0 e 100', () => {
		expect(calculo.descontoMaximo({ preco: 100, fatorVal: null, perc: 5, valor: 0, ajuste: 'V' }).valor).toBe(5);
		expect(calculo.descontoMaximo({ preco: 10, fatorVal: 1, perc: 0, valor: 50, ajuste: 'P' }).perc).toBe(100);
	});
});

describe('tabela base e recálculo de todas as tabelas', () => {
	const linha = (o) => ({
		CODIGO: o.tabela * 10, TABELA: o.tabela, TAB_DESCRICAO: `Tabela ${o.tabela}`, PRECO: 0, LBV: 0, LBC: 0, PONTO_EQUILIBRIO: 0, PROMOCAO: 0,
		AJUSTE_PELO_CUSTO_MEDIO: 'TABELA_PRECO', AJUSTE_CUSTO: 'P', TABELA_BASE_ID: 0, TIPO_REAJUSTE: 'PERCENTUAL', VALOR_REAJUSTE: 0,
		PERCENTUAL_REAJUSTE: 0, PERC_MARGEM_ADICIONAL_VENDA: 0, PROMOCIONAL_MARCADO: 'N', LIG_PROD_REFERENCIA: 0, ...o,
	});
	const ctx = (linhas, composicao = {}) => ({ produto: { codigo: 1, custo: 50, ultCusto: 50 }, indice: 0, casas: 2, linhas, composicao, descontos: [] });

	test('aplicarTabelaBase em percentual e valor', () => {
		expect(calculo.aplicarTabelaBase({ precoBase: 100, lbvBase: 30, tipo: 'PERCENTUAL', percentual: 10, regra: 'PRECO' }).preco).toBeCloseTo(110, 10);
		expect(calculo.aplicarTabelaBase({ precoBase: 100, lbvBase: 30, tipo: 'VALOR', valor: 5, regra: 'PRECO' }).preco).toBe(105);
		const l = calculo.aplicarTabelaBase({ precoBase: 100, lbvBase: 30, precoAtual: 0, tipo: 'VALOR', valor: 5, regra: 'LUCRO' });
		expect(l).toEqual({ preco: 100, lbv: 35 });
	});

	test('dependente usa o preço NOVO da base (base calculada primeiro)', () => {
		const c = ctx([
			linha({ tabela: 2, TABELA_BASE_ID: 1, PERCENTUAL_REAJUSTE: 10, PRECO: 1 }),
			linha({ tabela: 1, LBV: 50, PRECO: 80 }),
		]);
		const r = tabelas.recalcular(c, 60);
		const base = r.find((x) => x.tabela === 1);
		const dep = r.find((x) => x.tabela === 2);
		expect(base.depois.preco).toBe(120);
		expect(dep.depois.preco).toBe(132);
		expect(dep.base).toBe(1);
	});

	test('regra por lucro mantém o preço e recalcula LBV/LBC', () => {
		const r = tabelas.recalcular(ctx([linha({ tabela: 1, AJUSTE_PELO_CUSTO_MEDIO: 'LUCRO_BRUTO', PRECO: 100, LBV: 40 })]), 70);
		expect(r[0].depois.preco).toBe(100);
		expect(r[0].depois.lbv).toBeCloseTo(30, 6);
		expect(r[0].depois.lbc).toBeCloseTo(42.8571429, 6);
	});

	test('composição da tabela entra no preço e no ponto de equilíbrio', () => {
		const r = tabelas.recalcular(ctx([linha({ tabela: 1, LBV: 30 })], { 1: 10 }), 60);
		expect(r[0].depois.preco).toBe(100);
		expect(r[0].depois.pe).toBeCloseTo(66.67, 2);
	});

	test('sem composição usa o percentual adicional da linha, como o desktop', () => {
		const r = tabelas.recalcular(ctx([linha({ tabela: 1, LBV: 30, PERC_MARGEM_ADICIONAL_VENDA: 10 })]), 60);
		expect(r[0].depois.preco).toBe(100);
	});

	test('preço manual ("Ajustar novos valores") recalcula o LBV', () => {
		const r = tabelas.recalcular(ctx([linha({ tabela: 1, LBV: 30 })]), 60, { precosManuais: { 1: 120 } });
		expect(r[0].depois.preco).toBe(120);
		expect(r[0].depois.lbv).toBeCloseTo(50, 6);
	});
});

describe('bloqueio pela transação', () => {
	const t = (custo, bloq, tipo = 'C', ent = 'E') => ({ tipo, ent_sai: ent, custo, bloq_prod: bloq });
	test('CUSTO P ou M com BLOQ_PROD S bloqueia sempre', () => {
		expect(bloqueio.transacaoBloqueia(t('P', 'S'), { unitario: 1, custoMedio: 10 })).toBe(true);
		expect(bloqueio.transacaoBloqueia(t('M', 'S'), { unitario: 1, custoMedio: 10 })).toBe(true);
	});
	test('BLOQ_PROD M só quando o unitário passa o custo médio × fator × índice', () => {
		expect(bloqueio.transacaoBloqueia(t('P', 'M'), { unitario: 11, custoMedio: 10 })).toBe(true);
		expect(bloqueio.transacaoBloqueia(t('P', 'M'), { unitario: 9, custoMedio: 10 })).toBe(false);
		expect(bloqueio.transacaoBloqueia(t('P', 'M'), { unitario: 11, custoMedio: 10, fatorVal: 2 })).toBe(false);
		expect(bloqueio.transacaoBloqueia(t('P', 'M'), { unitario: 11, custoMedio: 2, indexado: true, indice: 6 })).toBe(false);
	});
	test('sem configuração, outra regra de custo, devolução ou saída não bloqueia', () => {
		expect(bloqueio.transacaoBloqueia(t('P', 'N'), { unitario: 99, custoMedio: 1 })).toBe(false);
		expect(bloqueio.transacaoBloqueia(t('A', 'S'), { unitario: 99, custoMedio: 1 })).toBe(false);
		expect(bloqueio.transacaoBloqueia(t('P', 'S', 'D'), { unitario: 99, custoMedio: 1 })).toBe(false);
		expect(bloqueio.transacaoBloqueia(t('P', 'S', 'C', 'S'), { unitario: 99, custoMedio: 1 })).toBe(false);
	});
	test('mensagem com o caminho do desbloqueio', () => {
		expect(bloqueio.mensagem({ codigo: 7, descricao: 'Parafuso' })).toBe('Produto 7 - Parafuso bloqueado para recálculo de preço: desbloqueie em Compras > Custos e preços > Desbloqueio de produtos.');
	});
});

describe('custo de aquisição pela transação', () => {
	const compra = (o) => ({
		custo: 'P', registros: 1, quantidade: 10, unitario: 100, desconto: 0, frete: 50, seguro: 0, outras: 0, difal: 0, perc_manip: 100,
		tipo_ipi: 'A', aliq_ipi: 10, aliq_subst: 0, cst: '000', inci_icms: 100, rec_icms: 0, aliq_icms: 12, difer: 0, aliq_cofins: 7.6, aliq_pis: 1.65,
		regime_tribut: 'N', tipo_desc_tribut: 'I', s_cofins: 'S', s_pis: 'S', s_icms: 'S', s_recol: 'S', s_st: 'S', s_ipi: 'S', s_outras: 'S', s_frete: 'S', s_seguro: 'S', s_difal: 'N', ...o,
	});
	test('CUSTO P com todos os encargos', () => {
		const c = custoMedio.componentesDaCompra(compra({}));
		// 100 - 7,6 - 1,65 - 12 + IPI (100 + 5) × 10% + frete 5
		expect(c.aquisicao).toBeCloseTo(100 - 7.6 - 1.65 - 12 + 10.5 + 5, 6);
	});
	test('CUSTO P sem marcar IPI e frete', () => {
		const c = custoMedio.componentesDaCompra(compra({ s_ipi: 'N', s_frete: 'N' }));
		expect(c.aquisicao).toBeCloseTo(100 - 7.6 - 1.65 - 12, 6);
	});
	test('CUSTO A (aquisição): só desconto e despesas', () => {
		const c = custoMedio.componentesDaCompra(compra({ custo: 'A', desconto: 100 }));
		expect(c.aquisicao).toBeCloseTo(90 + 5, 6);
	});
});
