/*
 * Tabelas de preços: atualizar pela base / dependentes e copiar para outra (services/precos/recalculo_tabelas.js), só as
 * partes puras, sem banco. Rodar: npx jest test/precos
 */
const { planejarDependente, situacaoCopia, margensIguais, descontosIguais } = require('../../services/precos/recalculo_tabelas');

const linha = (x) => ({
	CODIGO: x.TABELA * 100, TAB_DESCRICAO: `Tabela ${x.TABELA}`, PRECO: 0, LBV: 0, LBC: 0, PROMOCAO: 0, VALID_PROM: '1899-12-30', PONTO_EQUILIBRIO: 0,
	AJUSTE_PELO_CUSTO_MEDIO: 'TABELA_PRECO', AJUSTE_CUSTO: 'P', TABELA_BASE_ID: 0, TIPO_REAJUSTE: 'PERCENTUAL', VALOR_REAJUSTE: 0, PERCENTUAL_REAJUSTE: 0,
	PERC_MARGEM_ADICIONAL_VENDA: 0, PROMOCIONAL_MARCADO: 'N', ...x,
});
const ctx = (linhas, custo = 50) => ({ produto: { codigo: 7, custo }, indice: 0, casas: 2, linhas, composicao: {}, descontos: [] });
const tab = (x = {}) => ({ TABELA: 4, TAB_DESCRICAO: 'Regional', TABELA_BASE_ID: 1, AJUSTE_CUSTO: 'P', TIPO_REAJUSTE: 'PERCENTUAL', PERCENTUAL_REAJUSTE: 5, VALOR_REAJUSTE: 0, ...x });
const par = (base, dep, t = tab(), custo) => planejarDependente(ctx([linha({ TABELA: 1, ...base }), ...(dep ? [linha({ ...t, ...dep })] : [])], custo), t);

describe('atualizar pela tabela base', () => {
	test('percentual e valor sobre o preço da base', () => {
		expect(par({ PRECO: 100 }, { PRECO: 100, LBV: 40 })).toMatchObject({ situacao: 'altera', soMargem: false, n: { antes: { preco: 100 }, depois: { preco: 105, lbv: 40 } } });
		expect(par({ PRECO: 100 }, { PRECO: 100 }, tab({ TIPO_REAJUSTE: 'VALOR', VALOR_REAJUSTE: 7.5 })).n.depois.preco).toBeCloseTo(107.5, 7);
	});

	test('preço já certo não muda', () => {
		expect(par({ PRECO: 100 }, { PRECO: 105, LBV: 40 }).situacao).toBe('igual');
	});

	test('sem preço na base (ou sem a linha dela) mantém o preço da dependente', () => {
		expect(par({ PRECO: 0 }, { PRECO: 30 }).situacao).toBe('sem_preco');
		expect(planejarDependente(ctx([linha({ ...tab(), PRECO: 30 })]), tab()).situacao).toBe('sem_preco');
	});

	test('produto que falta na dependente entra com o preço e a margem calculados', () => {
		const p = par({ PRECO: 100 }, null);
		expect(p.situacao).toBe('novo');
		expect(p.n.depois.preco).toBeCloseTo(105, 7);
		expect(p.n.depois.lbv).toBeCloseTo(((105 - 50) / 105) * 100, 6);
	});

	test('tabela que ajusta lucros muda só a margem, exceto com o preço zerado', () => {
		const t = tab({ AJUSTE_CUSTO: 'L', PERCENTUAL_REAJUSTE: 10 });
		expect(par({ PRECO: 100, LBV: 50 }, { PRECO: 90, LBV: 30 }, t)).toMatchObject({ situacao: 'altera', soMargem: true, n: { depois: { preco: 90, lbv: 55 } } });
		expect(par({ PRECO: 100, LBV: 50 }, { PRECO: 0 }, t).n.depois.preco).toBe(100);
	});

	test('a regra do produto vale mais que a da tabela', () => {
		expect(par({ PRECO: 100, LBV: 50 }, { PRECO: 90, LBV: 30, AJUSTE_PELO_CUSTO_MEDIO: 'LUCRO_BRUTO' }).n.depois.preco).toBe(90);
	});

	test('a promoção marcada da dependente não é recalculada', () => {
		const p = par({ PRECO: 100 }, { PRECO: 100, PROMOCAO: 80, PROMOCIONAL_MARCADO: 'S', PERC_LBV_PROMOCAO: 10 });
		expect(p.n.promo).toBeNull();
		expect(p.n.depois.promocao).toBe(80);
	});

	test('reajuste em valor que zera o preço é impedido', () => {
		expect(par({ PRECO: 5 }, { PRECO: 4 }, tab({ TIPO_REAJUSTE: 'VALOR', VALOR_REAJUSTE: -5 })).situacao).toBe('impedido');
	});
});

describe('copiar para outra tabela', () => {
	const l = (x) => ({ preco_o: 10, preco_d: 10, promocao_o: 0, promocao_d: 0, validade_o: '', validade_d: '', marcado_o: 'N', marcado_d: 'N', lbv_o: 1, lbv_d: 1, existe: 1, difere: 0, ...x });

	test('sem preço na origem mantém o destino', () => {
		expect(situacaoCopia(l({ preco_o: 0, difere: 1 })).situacao).toBe('sem_preco');
	});

	test('o que muda em cada produto', () => {
		expect(situacaoCopia(l())).toEqual({ situacao: 'igual', muda: [] });
		expect(situacaoCopia(l({ existe: 0, preco_d: null })).situacao).toBe('novo');
		expect(situacaoCopia(l({ preco_o: '12.5000000', promocao_o: 9, difere: 1 })).muda).toEqual(['preco', 'promocao']);
		expect(situacaoCopia(l(), { margens: false, descontos: false }).muda).toEqual(['margem', 'desconto']);
		expect(situacaoCopia(l({ difere: 1 })).muda).toEqual(['outros']);
	});

	test('compara margens sem depender da ordem e descontos só das unidades da origem', () => {
		const a = { MARGEM: 1, PERCENTUAL: null, PROMOCAO: 'N' };
		const b = { MARGEM: 2, PERCENTUAL: '3.000', PROMOCAO: 'N' };
		expect(margensIguais([a, b], [{ ...b, PERCENTUAL: 3 }, { ...a, PERCENTUAL: 0 }])).toBe(true);
		expect(margensIguais([a], [])).toBe(false);
		const d = { UNIDADE: 1, PERC: '5.00', VALOR: '2.50000', PERC_PROMOCIONAL: 0, VALOR_PROMOCIONAL: null };
		expect(descontosIguais([d], [{ ...d, PERC: 5 }, { ...d, UNIDADE: 2 }])).toBe(true);
		expect(descontosIguais([d], [{ ...d, VALOR: 3 }])).toBe(false);
		expect(descontosIguais([d], [])).toBe(false);
	});
});
