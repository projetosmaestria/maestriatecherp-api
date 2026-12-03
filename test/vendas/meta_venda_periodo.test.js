/*
 * Metas no Dashboard de vendedores (services/vendas/meta_venda/periodo_regras e periodo; controller periodo):
 * distribuição da meta pelos dias úteis, realizado pelas regras de cada meta, travas de vendedor e departamento.
 * Rodar: npx jest test/vendas/meta_venda_periodo
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const o = f(); return () => o; } }));

const pr = require('../../services/vendas/meta_venda/periodo_regras');
const periodo = require('../../services/vendas/meta_venda/periodo');
const db = require('../../databases/sq_financeiro');

const CALC = { impostos: true, devolucoes: true, fretes: false };
const linha = (vendedor, dia, bruto, extra = {}) => ({ vendedor, filial: 1, dia, bruto, desconto: 0, frete: 0, impostos: 0, notas: 1, ...extra });
const meta = (o) => ({ codigo: 1, descricao: 'Meta', calc: CALC, vendas: [], devolucoes: [], ...o });

describe('distribuição da meta', () => {
	// 16/11/2026 a 15/12/2026: 22 dias úteis, 11 em novembro e 11 em dezembro
	const m = { ini: '2026-11-16', fim: '2026-12-15' };

	test('meta que cruza dois meses divide-se pelos dias úteis de cada mês', () => {
		expect(pr.parteDaMeta(22000, m, '2026-11-01', '2026-11-30')).toBeCloseTo(11000, 2);
		expect(pr.parteDaMeta(22000, m, '2026-12-01', '2026-12-31')).toBeCloseTo(11000, 2);
		expect(pr.parteDaMeta(22000, m, '2026-10-01', '2026-10-31')).toBe(0);
	});

	test('meta de mês cheio fica inteira no mês', () => {
		expect(pr.parteDaMeta(50000, { ini: '2026-11-01', fim: '2026-11-30' }, '2026-11-01', '2026-11-30')).toBeCloseTo(50000, 2);
	});

	test('meta do dia: só nos dias úteis; meta só de fim de semana divide-se pelos dias corridos', () => {
		expect(pr.metaDoDia(22000, m, '2026-11-16')).toBeCloseTo(1000, 2);
		expect(pr.metaDoDia(22000, m, '2026-11-21')).toBe(0); // sábado
		expect(pr.metaDoDia(22000, m, '2026-12-16')).toBe(0); // fora do período
		expect(pr.metaDoDia(1000, { ini: '2026-11-14', fim: '2026-11-15' }, '2026-11-15')).toBeCloseTo(500, 2);
		expect(pr.parteDaMeta(1000, { ini: '2026-11-14', fim: '2026-11-15' }, '2026-11-01', '2026-11-30')).toBeCloseTo(1000, 2);
	});
});

describe('montar', () => {
	const hoje = new Date(2026, 11, 2, 10); // 02/12/2026

	test('realizado pelas regras da meta: devolução desconta, vendedor sem meta e venda fora do período não contam', () => {
		const r = pr.montar({
			ano: 2026, mes: 11, hoje,
			metas: [meta({
				ini: '2026-11-01', fim: '2026-11-30', valores: new Map([[2, 10000]]),
				vendas: [linha(2, '2026-11-10', 6000, { desconto: 500, impostos: 100 }), linha(3, '2026-11-10', 9000), linha(2, '2026-12-01', 4000)],
				devolucoes: [linha(2, '2026-11-12', 1000)],
			})],
		});
		// 6000 − 500 − 100 − 1000 da devolução
		expect(r.resumo).toMatchObject({ meta: 10000, realizado: 4400, percentual: 44, situacao: 'nao_atingida' });
		expect(r.vendedores).toEqual([expect.objectContaining({ codigo: 2, meta: 10000, realizado: 4400 })]);
		expect(r.meses[10]).toEqual({ mes: '2026-11', meta: 10000, realizado: 4400 });
		expect(r.meses[11]).toEqual({ mes: '2026-12', meta: 0, realizado: 0 });
		expect(r.metas).toEqual([{ codigo: 1, descricao: 'Meta', inicio: '2026-11-01', fim: '2026-11-30', meta_no_mes: 10000 }]);
		expect(r.dias[r.dias.length - 1]).toMatchObject({ dia: '2026-11-30', meta_acumulada: 10000, realizado_acumulado: 4400 });
	});

	test('meta sem devoluções não desconta a devolução', () => {
		const r = pr.montar({
			ano: 2026, mes: 11, hoje,
			metas: [meta({ ini: '2026-11-01', fim: '2026-11-30', calc: { ...CALC, devolucoes: false }, valores: new Map([[2, 10000]]), vendas: [linha(2, '2026-11-10', 6000)], devolucoes: [linha(2, '2026-11-12', 1000)] })],
		});
		expect(r.resumo.realizado).toBe(6000);
	});

	test('meta que cruza meses: cada mês com a sua parte; esperado até hoje e dias depois de hoje sem realizado', () => {
		const r = pr.montar({
			ano: 2026, mes: 12, hoje,
			metas: [meta({ ini: '2026-11-16', fim: '2026-12-15', valores: new Map([[2, 22000]]), vendas: [linha(2, '2026-11-20', 5000), linha(2, '2026-12-01', 3000)] })],
		});
		expect(r.meses[10]).toEqual({ mes: '2026-11', meta: 11000, realizado: 5000 });
		expect(r.meses[11]).toEqual({ mes: '2026-12', meta: 11000, realizado: 3000 });
		// Dezembro até 02/12: dias úteis 01 e 02 → 2 × 1.000
		expect(r.resumo).toMatchObject({ meta: 11000, realizado: 3000, esperado: 2000 });
		expect(r.dias.find((d) => d.dia === '2026-12-02')).toMatchObject({ meta_acumulada: 2000, realizado_acumulado: 3000 });
		expect(r.dias.find((d) => d.dia === '2026-12-03').realizado_acumulado).toBeNull();
		expect(r.dias.find((d) => d.dia === '2026-12-31').meta_acumulada).toBe(11000);
	});

	test('sem metas: tudo zerado, sem vendedores', () => {
		const r = pr.montar({ ano: 2026, mes: 5, hoje, metas: [] });
		expect(r.resumo).toMatchObject({ meta: 0, realizado: 0, situacao: 'sem_meta' });
		expect(r.vendedores).toEqual([]);
		expect(r.meses).toHaveLength(12);
	});
});

describe('filtros', () => {
	const hoje = new Date(2026, 11, 2);
	beforeEach(() => db.query.mockReset());

	test('sem 017.83, 017.13 e 001.18: só o próprio vendedor, mesmo pedindo outros', async () => {
		const f = await periodo.filtros({ vendedores: '3,4', departamento: '2' }, { usuario: 7, vendedorRestrito: true, departamentoRestrito: true }, hoje);
		expect(f).toMatchObject({ ano: 2026, mes: 12, vendedores: [7], departamento: 0 });
		expect(db.query).not.toHaveBeenCalled();
	});

	test('sem 017.83: o departamento é o do usuário e a lista fica nos vendedores dele', async () => {
		db.query.mockResolvedValueOnce([{ d: 5 }]).mockResolvedValueOnce([{ c: 3 }, { c: 7 }]);
		const f = await periodo.filtros({ vendedores: '3,4', departamento: '2', ano: '2025', mes: '13' }, { usuario: 7, departamentoRestrito: true }, hoje);
		expect(f).toMatchObject({ ano: 2025, mes: 12, departamento: 5, vendedores: [3] });
	});

	test('com 017.83: "-1" = nenhum vendedor; vazio = todos; empresa não liberada = 403', async () => {
		expect((await periodo.filtros({ vendedores: '-1' }, {}, hoje)).vendedores).toEqual([]);
		expect((await periodo.filtros({}, {}, hoje)).vendedores).toBeNull();
		await expect(periodo.filtros({ empresa: '9' }, { empresaLiberada: async () => false }, hoje)).rejects.toMatchObject({ status: 403 });
	});
});

describe('metasDoAno', () => {
	beforeEach(() => db.query.mockReset());

	test('meta inativa só entra depois de encerrada; a empresa escolhida leva as metas de todas as empresas também', async () => {
		db.query.mockResolvedValueOnce([]);
		await periodo.metasDoAno({ ano: 2026, empresa: 3, vendedores: null }, { filiaisMeta: '' }, new Date(2026, 11, 2));
		const [sql, opcoes] = db.query.mock.calls[0];
		expect(sql).toContain("(IFNULL(m.ATIVO, 'S') <> 'N' OR m.DATA_FINAL < :hoje)");
		expect(sql).toContain('m.LIG_ID_FILIAL IN (0, :empresa)');
		expect(opcoes.replacements).toMatchObject({ hoje: '2026-12-02', empresa: 3, ini: '2026-01-01', fim: '2026-12-31' });
	});
});
