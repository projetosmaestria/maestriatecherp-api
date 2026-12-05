/*
 * Testes do Ranqueamento de Vendas em Tempo Real (services/vendas/ranqueamento_vendas/tempo_real_regras.js), sem banco:
 * período automático, calendário em dias úteis, meta e mínimo do período, mínimo fixo proporcional, médias e
 * estimativa, agrupamento por departamento e a retirada dos valores sem a 394.04.
 * Rodar: npx jest test/vendas/ranqueamento_tempo_real
 */
jest.mock('../../databases/sq_financeiro', () => ({ escape: (v) => `'${v}'`, query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => n, prefixo: () => 'x', multiEmpresa: () => false, config: () => '', porEmpresa: (f) => { const v = f(); return () => v; } }));

const tr = require('../../services/vendas/ranqueamento_vendas/tempo_real_regras');
const regras = require('../../services/vendas/ranqueamento_vendas/regras');

const hoje = new Date(2026, 11, 3); // quinta-feira, 03/12/2026
const usuario = { codigo: 7, departamento: 3 };
const TODAS = { outros_vendedores: true, outros_departamentos: true, periodo: true };
const NENHUMA = { outros_vendedores: false, outros_departamentos: false, periodo: false };

describe('periodo', () => {
	test('hoje, semana de domingo a sábado e mês corrente', () => {
		expect(tr.periodo('dia', hoje)).toEqual({ de: '2026-12-03', ate: '2026-12-03' });
		expect(tr.periodo('semana', hoje)).toEqual({ de: '2026-11-29', ate: '2026-12-05' });
		expect(tr.periodo('mes', hoje)).toEqual({ de: '2026-12-01', ate: '2026-12-31' });
	});
	test('no mês, com uma meta escolhida, vale o período dela', () => {
		expect(tr.periodo('mes', hoje, { de: '2026-11-20', ate: '2026-12-19' })).toEqual({ de: '2026-11-20', ate: '2026-12-19' });
	});
});

describe('normalizarFiltros', () => {
	test('padrão: hoje, por vendedor, sem meta', () => {
		expect(tr.normalizarFiltros({}, { pode: TODAS, usuario }, hoje)).toMatchObject({ periodo: 'dia', agrupar: 'vendedor', meta: 0, vendedor: 0, departamento: 0, empresa: 0 });
	});
	test('sem 394.02/.03: o próprio vendedor e o próprio departamento', () => {
		expect(tr.normalizarFiltros({ periodo: 'mes', agrupar: 'departamento', vendedor: 9, departamento: 4 }, { pode: NENHUMA, usuario }, hoje))
			.toMatchObject({ periodo: 'mes', agrupar: 'departamento', vendedor: 7, departamento: 3 });
	});
	test('valores desconhecidos voltam ao padrão', () => {
		expect(tr.normalizarFiltros({ periodo: 'ano', agrupar: 'x' }, { pode: TODAS, usuario }, hoje)).toMatchObject({ periodo: 'dia', agrupar: 'vendedor' });
	});
});

describe('calendario', () => {
	test('dezembro/2026: 23 dias úteis, 3 decorridos até quinta-feira 03', () => {
		expect(tr.calendario('2026-12-01', '2026-12-31', hoje)).toMatchObject({ dias_uteis: 23, decorridos: 3, restantes: 20 });
	});
	test('semana: 5 dias úteis, 4 decorridos (segunda a quinta)', () => {
		expect(tr.calendario('2026-11-29', '2026-12-05', hoje)).toMatchObject({ dias_uteis: 5, decorridos: 4, restantes: 1 });
	});
	test('período futuro: nada decorrido', () => {
		expect(tr.calendario('2027-01-01', '2027-01-31', hoje)).toMatchObject({ decorridos: 0 });
	});
});

describe('metasDoPeriodo', () => {
	const metaDez = { vendedor: 7, valor: 23000, de: '2026-12-01', ate: '2026-12-31' }; // 23 dias úteis → 1.000 por dia útil
	test('no mês: a meta inteira; o mínimo até hoje é a parte dos dias úteis decorridos', () => {
		expect(tr.metasDoPeriodo([metaDez], '2026-12-01', '2026-12-31', hoje).get(7)).toEqual({ meta: 23000, minimo: 3000 });
	});
	test('no dia: um dia útil da meta (o desktop mostrava a meta inteira)', () => {
		expect(tr.metasDoPeriodo([metaDez], '2026-12-03', '2026-12-03', hoje).get(7)).toEqual({ meta: 1000, minimo: 1000 });
	});
	test('na semana que começa em novembro: segunda 30/11 conta para novembro e terça a sexta para dezembro', () => {
		const nov = { vendedor: 7, valor: 21000, de: '2026-11-01', ate: '2026-11-30' }; // 21 dias úteis
		expect(tr.metasDoPeriodo([metaDez, nov], '2026-11-29', '2026-12-05', hoje).get(7)).toEqual({ meta: 4000 + 1000, minimo: 3000 + 1000 });
	});
	test('meta fora do período não entra', () => {
		expect(tr.metasDoPeriodo([{ ...metaDez, de: '2027-01-01', ate: '2027-01-31' }], '2026-12-01', '2026-12-31', hoje).size).toBe(0);
	});
});

describe('minimoFixoDoPeriodo', () => {
	test('mínimo de um dia útil × dias úteis decorridos do período (sem dividir duas vezes)', () => {
		expect(tr.minimoFixoDoPeriodo(23000, '2026-12-03', '2026-12-03', hoje)).toBe(1000);
		expect(tr.minimoFixoDoPeriodo(23000, '2026-12-01', '2026-12-31', hoje)).toBe(3000);
		expect(tr.minimoFixoDoPeriodo(0, '2026-12-01', '2026-12-31', hoje)).toBe(0);
	});
});

describe('completar, departamentos e permissões', () => {
	const cal = tr.calendario('2026-12-01', '2026-12-31', hoje);
	const base = regras.montarRanking({
		vendas: [
			{ chave: 7, nome: 'Ana', departamento: 1, departamento_nome: 'Loja', cor: '#ff0000', bruto: 9300, desconto: 300 },
			{ chave: 8, nome: 'Bruno', departamento: 2, departamento_nome: 'Externo', cor: '', bruto: 6000, desconto: 0 },
		],
		semVenda: [{ chave: 9, nome: 'Carla', departamento: 1, departamento_nome: 'Loja', cor: '#ff0000' }],
		minimos: new Map([[7, 3000]]), minimoFixo: 0,
	});
	const linhas = tr.completar(base, cal, {
		metas: new Map([[7, { meta: 23000 }]]),
		pedidos: new Map([[7, { quantidade: 4, total: 12000 }]]),
		clientes: new Map([[7, 31], [9, 5]]),
	});
	test('média por dia útil decorrido, estimativa, percentual da meta, pedidos e clientes', () => {
		expect(linhas[0]).toMatchObject({ chave: 7, liquido: 9000, media_dia: 3000, estimado: 69000, meta: 23000, percentual_meta: 39.13, pedidos: 4, pedidos_valor: 12000, media_pedidos_dia: 4000, clientes: 31 });
		expect(linhas[2]).toMatchObject({ chave: 9, liquido: 0, meta: 0, percentual_meta: null, pedidos: 0, clientes: 5 });
	});
	test('por departamento: maior total primeiro, posição e acumulado dentro do departamento', () => {
		const g = tr.agruparPorDepartamento(linhas);
		expect(g.map((x) => [x.nome, x.posicao, x.liquido])).toEqual([['Loja', 1, 9000], ['Externo', 2, 6000]]);
		expect(g[0].vendedores.map((v) => [v.nome, v.posicao_departamento, v.acumulado])).toEqual([['Ana', 1, 9000], ['Carla', 2, 9000]]);
	});
	test('totais', () => {
		expect(tr.totais(linhas)).toMatchObject({ liquido: 15000, meta: 23000, pedidos: 4, pedidos_valor: 12000 });
	});
	test('sem 394.04: nenhum valor em reais, mas posição, pedidos, clientes e o "abaixo do mínimo" ficam', () => {
		const s = tr.semValores(linhas)[0];
		['liquido', 'meta', 'media_dia', 'estimado', 'pedidos_valor', 'minimo', 'bruto'].forEach((k) => expect(s).not.toHaveProperty(k));
		expect(s).toMatchObject({ posicao: 1, pedidos: 4, clientes: 31 });
		const d = tr.departamentosSemValores(tr.agruparPorDepartamento(linhas))[0];
		expect(d).not.toHaveProperty('liquido');
		expect(d.vendedores[0]).not.toHaveProperty('acumulado');
	});
});

describe('parametros (lista de transações)', () => {
	test('lista só com transações de venda: as devoluções não ficam presas à lista', () => {
		expect(regras.parametros(null, true, false)).toMatchObject({ com_transacoes: true, devolucoes_da_lista: false });
		expect(regras.parametros(null, true, true)).toMatchObject({ com_transacoes: true, devolucoes_da_lista: true });
		expect(regras.parametros(null, false, false)).toMatchObject({ com_transacoes: false, devolucoes_da_lista: false });
	});
});
