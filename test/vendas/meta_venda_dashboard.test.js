/*
 * Testes do Dashboard de metas (services/vendas/meta_venda/dashboard_regras e as condições SQL de dashboard), sem banco:
 * filtros com a trava da 033.17, transações da meta, valor considerado, calendário em dias úteis, resumo, montagem por
 * vendedor e departamento e a série. A conferência com o desktop nas bases reais está em docs/metas/dashboard_metas.md.
 * Rodar: npx jest test/vendas/meta_venda_dashboard
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const o = f(); return () => o; } }));

const dr = require('../../services/vendas/meta_venda/dashboard_regras');
const dashboard = require('../../services/vendas/meta_venda/dashboard');
const db = require('../../databases/sq_financeiro');

const HOJE = new Date(2026, 10, 18); // quarta-feira, 18/11/2026
const NOV = dr.calendario('2026-11-01', '2026-11-30', HOJE);
const TUDO = { impostos: true, devolucoes: true, fretes: true };
const NADA = { impostos: false, devolucoes: false, fretes: false };
const filtros = (extra = {}) => dr.normalizarFiltros({}, extra);

describe('filtros', () => {
	test('sem a 033.17 só o próprio vendedor, inclusive na série', () => {
		expect(dr.normalizarFiltros({ vendedor: '9', serie: 'departamento:2' }, { restrito: true, usuario: 5 }))
			.toEqual({ empresa: 0, vendedor: 5, serie: { tipo: 'vendedor', codigo: 5 }, restrito: true });
	});
	test('meta de uma empresa fixa a empresa; série escolhida ou a do vendedor filtrado', () => {
		expect(dr.normalizarFiltros({ empresa: '3' }, { filialMeta: 2 }).empresa).toBe(2);
		expect(dr.normalizarFiltros({ empresa: '3' }).empresa).toBe(3);
		expect(dr.normalizarFiltros({ serie: 'departamento:4' }).serie).toEqual({ tipo: 'departamento', codigo: 4 });
		expect(dr.normalizarFiltros({ vendedor: '7', serie: 'departamento:4' }).serie).toEqual({ tipo: 'vendedor', codigo: 7 });
		expect(dr.normalizarFiltros({ serie: 'x:1; DROP' }).serie).toEqual({ tipo: '', codigo: 0 });
	});
});

describe('transações da meta', () => {
	test('sem lista: vendas tipo V e todas as devoluções de venda', () => {
		expect(dr.criterioTransacoes([])).toEqual({ vendas_por_lista: false, devolucoes_por_lista: false, qtd: 0 });
	});
	test('lista só com vendas: devoluções continuam todas (o desktop não descontava nenhuma)', () => {
		expect(dr.criterioTransacoes([{ ent_sai: 'S', tipo: 'V' }])).toMatchObject({ vendas_por_lista: true, devolucoes_por_lista: false });
	});
	test('lista com devolução de venda: só ela desconta', () => {
		expect(dr.criterioTransacoes([{ ent_sai: 'S', tipo: 'V' }, { ent_sai: 'E', tipo: 'D' }])).toMatchObject({ vendas_por_lista: true, devolucoes_por_lista: true });
		expect(dr.criterioTransacoes([{ ent_sai: 'E', tipo: 'C' }])).toMatchObject({ vendas_por_lista: false, devolucoes_por_lista: false });
	});

	const base = { meta: 1, ini: '2026-11-01', fim: '2026-11-30' };
	test('condições das vendas', () => {
		const semLista = dashboard.condicoes({ ...base, criterio: dr.criterioTransacoes([]) }, ' AND CN.FILIAL IN (1)');
		expect(semLista.sql).toContain("T.ENT_SAI = 'S'");
		expect(semLista.sql).toContain("T.TIPO = 'V'");
		expect(semLista.sql).toContain("IFNULL(CN.SITUACAO_NFSE, '') <> 'D'");
		expect(semLista.sql).toMatch(/AND CN\.FILIAL IN \(1\)$/);
		const comLista = dashboard.condicoes({ ...base, empresa: 2, vendedor: 7, criterio: { vendas_por_lista: true } });
		expect(comLista.sql).toContain('metas_transacao mt WHERE mt.LIG_ID_META = :meta');
		expect(comLista.sql).not.toContain("T.TIPO = 'V'");
		expect(comLista.params).toEqual({ ...base, empresa: 2, vendedor: 7 });
	});
	test('condições das devoluções', () => {
		const todas = dashboard.condicoes({ ...base, devolucao: true, criterio: { vendas_por_lista: true, devolucoes_por_lista: false } });
		expect(todas.sql).toContain("T.ENT_SAI = 'E' AND T.TIPO IN ('D', 'P')");
		expect(todas.sql).not.toContain('metas_transacao');
		const daLista = dashboard.condicoes({ ...base, devolucao: true, departamento: 0, dia: '2026-11-03', criterio: { devolucoes_por_lista: true } });
		expect(daLista.sql).toContain('metas_transacao');
		expect(daLista.sql).toContain('IFNULL(v.DEPARTAMENTO_ID, 0) = :departamento');
		expect(daLista.params).toMatchObject({ departamento: 0, dia: '2026-11-03' });
	});
	test('itens: produtos e serviços, impostos por LEFT JOIN, sem itens cancelados', () => {
		const sql = dashboard.itens('1 = 1');
		expect(sql).toContain('UNION ALL');
		expect(sql).toContain("LEFT JOIN principal.mvto_tributos TR ON TR.CHAVE_MVTO = MP.CHAVE_MVTO AND TR.PRODUTO = MP.PRODUTO AND TR.ITEM = MP.ITEM AND TR.PROD_SERV = 'P'");
		expect(sql).toContain("TR.PRODUTO = MS.SERVICO AND TR.ITEM = MS.ITEM AND TR.PROD_SERV = 'S'");
		expect(sql).toContain("IFNULL(MP.CANCELADA, 'N') <> 'S'");
		expect(sql).toContain("IFNULL(MS.CANCELADA, 'N') <> 'S'");
	});
});

describe('valor considerado', () => {
	const a = { bruto: 1000, desconto: 50, frete: 30, impostos: 120 };
	test('bruto − desconto, + frete com "Fretes", − impostos com "Impostos"', () => {
		expect(dr.valorConsiderado(a, NADA)).toBe(950);
		expect(dr.valorConsiderado(a, { ...NADA, fretes: true })).toBe(980);
		expect(dr.valorConsiderado(a, { ...NADA, impostos: true })).toBe(830);
		expect(dr.valorConsiderado(a, TUDO)).toBe(860);
	});
});

describe('calendário e resumo', () => {
	test('novembro de 2026: 21 dias úteis, 13 decorridos contando hoje, 9 para vender contando hoje', () => {
		expect(NOV).toMatchObject({ dias_uteis: 21, decorridos: 13, para_vender: 9, situacao: 'A' });
		expect(NOV.fracao).toBeCloseTo(13 / 21);
	});
	test('período encerrado e futuro', () => {
		expect(dr.calendario('2026-10-01', '2026-10-31', HOJE)).toMatchObject({ situacao: 'E', fracao: 1, para_vender: 0, decorridos: 22 });
		expect(dr.calendario('2026-12-01', '2026-12-31', HOJE)).toMatchObject({ situacao: 'F', fracao: 0, decorridos: 0, para_vender: 23 });
	});
	test('sábado não conta como dia para vender', () => {
		expect(dr.calendario('2026-11-01', '2026-11-30', new Date(2026, 10, 21))).toMatchObject({ decorridos: 15, para_vender: 6 });
	});
	test('resumo: esperado, projeção, necessário por dia e situação', () => {
		const r = dr.resumo(21000, 13000, NOV);
		expect(r).toMatchObject({ meta: 21000, realizado: 13000, falta: 8000, percentual: 61.9, esperado: 13000, projecao: 21000, situacao: 'no_ritmo' });
		expect(r.necessario_dia).toBe(888.89);
		expect(dr.resumo(21000, 6500, NOV).situacao).toBe('abaixo');
		expect(dr.resumo(21000, 22000, NOV)).toMatchObject({ situacao: 'atingida', falta: 0, necessario_dia: null });
		expect(dr.resumo(0, 500, NOV)).toMatchObject({ situacao: 'sem_meta', percentual: null });
		expect(dr.resumo(100, 50, dr.calendario('2026-10-01', '2026-10-31', HOJE))).toMatchObject({ situacao: 'nao_atingida', projecao: 50 });
		expect(dr.resumo(100, 0, dr.calendario('2026-12-01', '2026-12-31', HOJE))).toMatchObject({ situacao: 'futura', projecao: null });
	});
});

describe('montar', () => {
	const pessoas = new Map([
		[1, { nome: 'Ana', apelido: 'ANA', departamento: 10, departamento_nome: 'Loja', cor: '' }],
		[2, { nome: 'Bruno', apelido: '', departamento: 10, departamento_nome: 'Loja', cor: '' }],
		[3, { nome: 'Caio', apelido: '', departamento: 20, departamento_nome: 'Externo', cor: '' }],
	]);
	const departamentos = new Map([[10, { nome: 'Loja' }], [20, { nome: 'Externo' }], [30, { nome: 'Online' }]]);
	const vendas = [
		{ vendedor: 1, filial: 1, dia: '2026-11-03', bruto: 1000, desconto: 0, frete: 0, impostos: 100, notas: 2 },
		{ vendedor: 1, filial: 2, dia: '2026-11-04', bruto: 500, desconto: 0, frete: 0, impostos: 50, notas: 1 },
		{ vendedor: 3, filial: 1, dia: '2026-11-04', bruto: 300, desconto: 0, frete: 0, impostos: 0, notas: 1 },
	];
	const devolucoes = [{ vendedor: 1, filial: 1, dia: '2026-11-05', bruto: 200, desconto: 0, frete: 0, impostos: 20, notas: 1 }];
	const metasVendedor = new Map([[1, 2000], [2, 1000]]);
	const metasDepartamento = new Map([[10, 3000], [30, 500]]);
	const montar = (f = filtros(), calc = { impostos: true, devolucoes: true, fretes: false }) => dr.montar({ vendas, devolucoes, calc, metasVendedor, metasDepartamento, pessoas, departamentos, cal: NOV, f });

	test('meta do vendedor uma vez só, mesmo vendendo em duas empresas; devoluções descontadas', () => {
		const r = montar();
		const ana = r.vendedores.find((v) => v.codigo === 1);
		expect(ana).toMatchObject({ meta: 2000, realizado: 1170, sem_meta: false, percentual: 58.5 });
		expect(ana.vendas).toMatchObject({ bruto: 1500, impostos: 150, valor: 1350, notas: 3 });
		expect(ana.devolucoes).toMatchObject({ valor: 180 });
		expect(ana.empresas).toEqual([{ filial: 1, realizado: 720 }, { filial: 2, realizado: 450 }]);
	});
	test('vendedor com meta e sem venda aparece com 0%; quem vendeu sem meta aparece no fim', () => {
		const r = montar();
		expect(r.vendedores.map((v) => v.codigo)).toEqual([1, 2, 3]);
		expect(r.vendedores[1]).toMatchObject({ codigo: 2, realizado: 0, percentual: 0 });
		expect(r.vendedores[2]).toMatchObject({ codigo: 3, sem_meta: true, realizado: 300, situacao: 'sem_meta' });
	});
	test('sem "Devoluções" a devolução aparece mas não desconta', () => {
		const ana = montar(filtros(), { impostos: true, devolucoes: false, fretes: false }).vendedores.find((v) => v.codigo === 1);
		expect(ana).toMatchObject({ realizado: 1350 });
		expect(ana.devolucoes.valor).toBe(180);
	});
	test('departamentos: soma de todos os vendedores do departamento; departamento com meta e sem venda aparece', () => {
		const r = montar();
		expect(r.departamentos.find((d) => d.codigo === 10)).toMatchObject({ meta: 3000, realizado: 1170, vendedores: 2 });
		expect(r.departamentos.find((d) => d.codigo === 30)).toMatchObject({ meta: 500, realizado: 0, vendedores: 0 });
		expect(r.departamentos.find((d) => d.codigo === 20)).toMatchObject({ sem_meta: true, realizado: 300 });
	});
	test('totais: dos vendedores e departamentos com meta, e o geral de todos', () => {
		const r = montar();
		expect(r.totais.vendedores).toMatchObject({ meta: 3000, realizado: 1170 });
		expect(r.totais.departamentos).toMatchObject({ meta: 3500, realizado: 1170 });
		expect(r.totais.geral.realizado).toBe(1470);
	});
	test('sem a 033.17: só o próprio vendedor e nenhum departamento', () => {
		const f = dr.normalizarFiltros({}, { restrito: true, usuario: 1 });
		const r = dr.montar({ vendas: vendas.filter((v) => v.vendedor === 1), devolucoes, calc: TUDO, metasVendedor, metasDepartamento, pessoas, departamentos, cal: NOV, f });
		expect(r.vendedores.map((v) => v.codigo)).toEqual([1]);
		expect(r.departamentos).toEqual([]);
		expect(r.totais.departamentos).toBeNull();
	});
	test('série de todos os vendedores com meta: acumulado até hoje e meta em dias úteis', () => {
		const s = montar().serie;
		expect(s).toMatchObject({ tipo: 'vendedores', meta: 3000 });
		expect(s.pontos).toHaveLength(30);
		const p = Object.fromEntries(s.pontos.map((x) => [x.dia, x]));
		expect(p['2026-11-01']).toMatchObject({ util: false, meta_acumulada: 0, realizado_acumulado: 0 });
		expect(p['2026-11-03']).toMatchObject({ meta_acumulada: 285.71, realizado_dia: 900, realizado_acumulado: 900 });
		expect(p['2026-11-05']).toMatchObject({ realizado_dia: -180, realizado_acumulado: 1170 });
		expect(p['2026-11-30']).toMatchObject({ meta_acumulada: 3000, realizado_acumulado: null });
		expect(p['2026-11-07'].meta_acumulada).toBe(p['2026-11-06'].meta_acumulada); // sábado não sobe a meta
	});
	test('série de um departamento', () => {
		const s = montar(dr.normalizarFiltros({ serie: 'departamento:20' })).serie;
		expect(s).toMatchObject({ tipo: 'departamento', codigo: 20, titulo: 'Externo', meta: 0 });
		expect(s.pontos.find((x) => x.dia === '2026-11-18').realizado_acumulado).toBe(300);
	});
});

describe('metas do seletor', () => {
	const linha = (codigo, ini, fim, ativo = 'S') => ({ codigo, descricao: `M${codigo}`, ativo, filial: 0, DATA_INICIAL: ini, DATA_FINAL: fim, nome_empresa: null });
	test('sugere a ativa vigente hoje; sem ela, a mais recente já iniciada', async () => {
		db.query.mockResolvedValueOnce([linha(3, '2026-12-01', '2026-12-31'), linha(2, '2026-11-01', '2026-11-30', 'N'), linha(1, '2026-10-01', '2026-10-31')]);
		const r = await dashboard.metasDoDashboard({ filiaisMeta: '', restrito: false }, HOJE);
		expect(r.atual).toBe(2); // a vigente está inativa: vale a mais recente já iniciada (a própria 2; a 3 ainda não começou)
		expect(r.data.map((m) => m.codigo)).toEqual([3, 2, 1]);
		expect(r.data[0]).toMatchObject({ texto_empresa: 'Todas', periodo: { situacao: expect.any(String) } });
		db.query.mockResolvedValueOnce([linha(3, '2026-12-01', '2026-12-31'), linha(2, '2026-11-01', '2026-11-30')]);
		expect((await dashboard.metasDoDashboard({ filiaisMeta: '' }, HOJE)).atual).toBe(2);
	});
	test('sem a 033.17 só as metas com o próprio vendedor; empresas liberadas no SQL', async () => {
		db.query.mockResolvedValueOnce([]);
		await dashboard.metasDoDashboard({ filiaisMeta: ' AND m.LIG_ID_FILIAL IN (0, 1)', restrito: true, usuario: 7 }, HOJE);
		const [sql, opcoes] = db.query.mock.calls[db.query.mock.calls.length - 1];
		expect(sql).toContain('mv.LIG_ID_VENDEDOR = :usuario');
		expect(sql).toContain('AND m.LIG_ID_FILIAL IN (0, 1)');
		expect(opcoes.replacements).toEqual({ usuario: 7 });
	});
});
