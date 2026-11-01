/*
 * Testes do reajuste de preços no serviço único (services/precos/reajuste.js e as opções novas de tabelas.recalcular),
 * sem banco. Rodar: npx jest test/precos
 */
const calculo = require('../../services/precos/calculo');
const tabelas = require('../../services/precos/tabelas');
const reajuste = require('../../services/precos/reajuste');

const linha = (x) => ({
	CODIGO: x.tabela * 100, TABELA: x.tabela, TAB_DESCRICAO: `Tabela ${x.tabela}`, PRECO: 0, LBV: 0, LBC: 0, PROMOCAO: 0, VALID_PROM: '1899-12-30',
	AJUSTE_PELO_CUSTO_MEDIO: 'TABELA_PRECO', AJUSTE_CUSTO: 'P', AJUSTE_DESC: 'V', TABELA_BASE_ID: 0, TIPO_REAJUSTE: 'PERCENTUAL',
	VALOR_REAJUSTE: 0, PERCENTUAL_REAJUSTE: 0, PERC_MARGEM_ADICIONAL_VENDA: 0, PROMOCIONAL_MARCADO: 'N', ...x,
});
const contexto = (linhas, { custo = 50, composicao = {}, descontos = [], indexado = false, indice = 0 } = {}) => ({
	produto: { codigo: 7, descricao: 'Produto', custo, ultCusto: custo, indexado }, indice, casas: 2, linhas, composicao, descontos,
});

describe('estado inicial e ajustes em lote', () => {
	const ctx = contexto([linha({ tabela: 1, PRECO: 100, LBV: 50, LBC: 100 })], {
		descontos: [{ TABELA: 1, UNIDADE: 1, PERC: 10, VALOR: 10, FATOR_VAL: 1, AJUSTE_DESC: 'V' }, { TABELA: 1, UNIDADE: 2, PERC: 5, VALOR: 60, FATOR_VAL: 12 }],
	});
	const inicial = reajuste.estadoInicial(ctx, { tabela: 1, unidade: { item: 1, sigla: 'UN', fator: 1 } });

	test('lê preço, LBV e o desconto da unidade', () => {
		expect(inicial).toMatchObject({ preco: 100, lbv: 50, custo: 50, descPerc: 10, descValor: 10, temDesconto: true, regra: 'PRECO' });
		expect(reajuste.estadoInicial(ctx, { tabela: 9 })).toBeNull();
	});

	test('reajustar preço 10% recalcula LBV, LBC e o valor do desconto (mantém o percentual)', () => {
		const f = reajuste.aplicarAjuste(inicial, { ajuste: 'preco_reajustar', modo: 'percentual', valor: 10 });
		expect(f.preco).toBeCloseTo(110, 7);
		expect(f.lbv).toBeCloseTo(((110 - 50) / 110) * 100, 6);
		expect(f.lbc).toBeCloseTo(120, 6);
		expect(f.descPerc).toBe(10);
		expect(f.descValor).toBeCloseTo(11, 5);
		expect(reajuste.camposAlterados(inicial, f)).toEqual(expect.arrayContaining(['preco', 'lbv', 'desconto']));
	});

	test('alterar para o valor atual não recalcula a linha', () => {
		const incoerente = { ...inicial, lbv: 10 };
		const f = reajuste.aplicarAjuste(incoerente, { ajuste: 'preco_alterar', valor: 100 });
		expect(f.lbv).toBe(10);
		expect(reajuste.camposAlterados(incoerente, f)).toEqual([]);
	});

	test('reajustar custo pela regra PRECO mantém o LBV; pela regra LUCRO mantém o preço', () => {
		const f = reajuste.aplicarAjuste(inicial, { ajuste: 'custo_medio_reajustar', modo: 'percentual', valor: 20 });
		expect(f.custo).toBeCloseTo(60, 7);
		expect(f.lbv).toBe(50);
		expect(f.preco).toBeCloseTo(120, 7);
		const lucro = { ...inicial, regra: 'LUCRO' };
		const g = reajuste.aplicarAjuste(lucro, { ajuste: 'custo_medio_alterar', valor: 60 });
		expect(g.preco).toBe(100);
		expect(g.lbv).toBeCloseTo(40, 7);
	});

	test('alterar LBV e LBC levam ao mesmo preço pela margem', () => {
		const a = reajuste.aplicarAjuste(inicial, { ajuste: 'lbv_alterar', valor: 60 });
		expect(a.preco).toBeCloseTo(125, 7);
		const b = reajuste.aplicarAjuste(inicial, { ajuste: 'lbc_alterar', valor: 150 });
		expect(b.preco).toBeCloseTo(125, 7);
		expect(b.lbv).toBeCloseTo(60, 6);
	});

	test('LBV + margem adicional ≥ 100 mantém o preço e avisa (como getValorPrecoVenda)', () => {
		const f = reajuste.aplicarAjuste(inicial, { ajuste: 'lbv_alterar', valor: 100 });
		expect(f.preco).toBe(100);
		expect(f.avisos.length).toBe(1);
	});

	test('margens adicionais escolhidas trocam a composição e marcam a troca', () => {
		const f = reajuste.aplicarAjuste(inicial, { ajuste: 'margem_adicional', margens: [{ codigo: 1, perc: 3 }, { codigo: 2, perc: 7 }] });
		expect(f.comp).toBe(10);
		expect(f.margens).toEqual([1, 2]);
		expect(f.margemAlterada).toBe(true);
		expect(f.preco).toBeCloseTo(calculo.precoPelaMargem(50, 50, 10), 6);
	});

	test('desconto em valor recalcula o percentual; em % recalcula o valor', () => {
		const v = reajuste.aplicarAjuste(inicial, { ajuste: 'desconto_alterar', modo: 'valor', valor: 25 });
		expect(v.descPerc).toBe(25);
		expect(v.descAlterado).toBe(true);
		const p = reajuste.aplicarAjuste(inicial, { ajuste: 'desconto_reajustar', modo: 'percentual', valor: 5 });
		expect(p.descPerc).toBe(15);
		expect(p.descValor).toBeCloseTo(15, 5);
	});

	test('promoção: sobre o preço, alterar e validade', () => {
		const a = reajuste.aplicarAjuste(inicial, { ajuste: 'promocao_sobre_preco', valor: -15 });
		expect(a.promocao).toBeCloseTo(85, 7);
		const b = reajuste.aplicarAjuste(a, { ajuste: 'promocao_validade', data: '2026-12-31' });
		expect(b.validProm).toBe('2026-12-31');
		expect(reajuste.camposAlterados(inicial, b)).toEqual(['promocao', 'validade']);
	});

	test('custo pela engenharia: indexado divide pelo índice; sem composição avisa', () => {
		const idx = reajuste.estadoInicial(contexto([linha({ tabela: 1, PRECO: 10, LBV: 20 })], { custo: 2, indexado: true, indice: 5 }), { tabela: 1, engenharia: 20 });
		expect(reajuste.aplicarAjuste(idx, { ajuste: 'custo_engenharia' }).custo).toBeCloseTo(4, 7);
		const sem = reajuste.aplicarAjuste(inicial, { ajuste: 'custo_engenharia' });
		expect(sem.custo).toBe(50);
		expect(sem.avisos[0]).toMatch(/composição/);
	});
});

describe('unidade com fator (correção R1)', () => {
	const ctx = contexto([linha({ tabela: 1, PRECO: 10, LBV: 50 })], { custo: 5, descontos: [{ TABELA: 1, UNIDADE: 2, PERC: 4, VALOR: 4.8, FATOR_VAL: 12 }] });
	const cx = reajuste.estadoInicial(ctx, { tabela: 1, unidade: { item: 2, sigla: 'CX', fator: 12 } });
	test('preço digitado na caixa é gravado na unidade base e o LBV não muda com o fator', () => {
		const f = reajuste.aplicarAjuste(cx, { ajuste: 'preco_alterar', valor: 132 });
		expect(f.preco).toBeCloseTo(11, 7);
		expect(f.lbv).toBeCloseTo(((11 - 5) / 11) * 100, 6);
		expect(reajuste.precoUnidade(f)).toBeCloseTo(132, 6);
		expect(f.descValor).toBeCloseTo(132 * 0.04, 5);
	});
	test('promoção sobre o preço da caixa', () => {
		const f = reajuste.aplicarAjuste(cx, { ajuste: 'promocao_sobre_preco', valor: -10 });
		expect(reajuste.precoUnidade(f, f.promocao)).toBeCloseTo(108, 6);
		expect(f.promocao).toBeCloseTo(9, 7);
	});
});

describe('lista de ajustes: ordem, alcance e planilha', () => {
	const ctx = contexto([linha({ tabela: 1, PRECO: 100, LBV: 50 })]);
	const i = reajuste.estadoInicial(ctx, { tabela: 1 });
	test('aplica na ordem e respeita o alcance e os valores por linha', () => {
		const ajustes = [
			{ ajuste: 'preco_reajustar', modo: 'percentual', valor: 10 },
			{ ajuste: 'preco_alterar', valor: 99, alcance: ['8-1'] },
			{ ajuste: 'preco_alterar', valores: { '7-0': 150 } },
		];
		expect(reajuste.aplicarAjustes(i, ajustes, { chave: '7-0' }).preco).toBe(150);
		expect(reajuste.aplicarAjustes(i, ajustes.slice(0, 2), { chave: '7-0' }).preco).toBeCloseTo(110, 7);
	});
	test('sem a permissão de custos os ajustes de custo são ignorados', () => {
		const f = reajuste.aplicarAjustes(i, [{ ajuste: 'custo_medio_alterar', valor: 80 }], { chave: '7-0', podeCusto: false });
		expect(f.custo).toBe(50);
		expect(reajuste.exigeCusto('custo_engenharia')).toBe(true);
		expect(reajuste.exigeCusto('preco_alterar')).toBe(false);
	});
});

describe('planejar: tabela da linha, dependentes e outras tabelas', () => {
	const ctx = contexto([
		linha({ tabela: 1, PRECO: 100, LBV: 50 }),
		linha({ tabela: 2, PRECO: 80, LBV: 37.5 }),
		linha({ tabela: 4, PRECO: 105, LBV: 50, TABELA_BASE_ID: 1, PERCENTUAL_REAJUSTE: 5 }),
	]);
	const i = reajuste.estadoInicial(ctx, { tabela: 1 });

	test('só o preço mudou: grava a tabela e a dependente (opção marcada); a outra tabela fica', () => {
		const f = reajuste.aplicarAjuste(i, { ajuste: 'preco_alterar', valor: 120 });
		const p = reajuste.planejar(ctx, i, f, { dependentes: true });
		expect(p.custoMudou).toBe(false);
		expect(p.dependentes).toEqual([4]);
		const porTabela = Object.fromEntries(p.novas.map((n) => [n.tabela, n]));
		expect(Object.keys(porTabela).map(Number).sort()).toEqual([1, 4]);
		expect(porTabela[1].depois.preco).toBe(120);
		expect(porTabela[4].depois.preco).toBeCloseTo(126, 7);
		expect(reajuste.planejar(ctx, i, f, { dependentes: false }).novas.map((n) => n.tabela)).toEqual([1]);
	});

	test('custo mudou: as outras tabelas seguem a regra, com LBC calculado (correção R2)', () => {
		const f = reajuste.aplicarAjuste(i, { ajuste: 'custo_medio_alterar', valor: 60 });
		const p = reajuste.planejar(ctx, i, f, { dependentes: false });
		expect(p.custoMudou).toBe(true);
		const t2 = p.novas.find((n) => n.tabela === 2);
		expect(t2.depois.preco).toBeCloseTo(96, 6);
		expect(t2.depois.lbc).toBeCloseTo(calculo.lbcPeloLbv(60, 37.5), 6);
		expect(p.novas.some((n) => n.tabela === 4)).toBe(false);
	});

	test('linha da tela: validade e margem adicional entram como alteração', () => {
		const f = reajuste.aplicarAjuste(i, { ajuste: 'promocao_validade', data: '2026-12-31' });
		const n = reajuste.planejar(ctx, i, f, { dependentes: false }).novas[0];
		expect(n.alterou).toBe(true);
		expect(n.validProm).toBe('2026-12-31');
		const m = reajuste.aplicarAjuste(i, { ajuste: 'margem_adicional', margens: [{ codigo: 1, perc: 3 }] });
		const nm = reajuste.planejar(ctx, i, m, { dependentes: false }).novas.find((x) => x.tabela === 1);
		expect(nm.percAdicionalVenda).toBe(3);
		expect(nm.comp).toBe(3);
	});

	test('nada mudou: a linha da tela não grava', () => {
		const n = reajuste.planejar(ctx, i, i, { dependentes: false }).novas[0];
		expect(n.alterou).toBe(false);
	});
});

describe('tabelas.dataTexto', () => {
	test('datas vazias do desktop viram texto vazio', () => {
		expect(tabelas.dataTexto('1899-12-30')).toBe('');
		expect(tabelas.dataTexto('0000-00-00')).toBe('');
		expect(tabelas.dataTexto('2026-11-30')).toBe('2026-11-30');
		expect(tabelas.dataTexto(null)).toBe('');
	});
});
