/*
 * BI > Planejamento estratégico: consistência do catálogo de indicadores e dos modelos por perfil de negócio.
 * Sem banco: os cálculos são conferidos só quanto à forma (função ou pendente com o motivo) e ao jeito de chamar.
 * Rodar: npx jest test/bi
 */
jest.mock('../../utils/banco_empresa', () => ({ banco: (n) => `demo_${n}`, prefixo: () => 'demo', chave: () => 'demo', config: () => undefined, multiEmpresa: () => false, porEmpresa: (criar) => { const v = criar(); return () => v; } }));
jest.mock('../../databases/sq_principal', () => ({ query: jest.fn() }));
const principal = require('../../databases/sq_principal');
const catalogo = require('../../services/bi/planejamento/catalogo');
const { calcular, SIMULTANEOS } = require('../../services/bi/planejamento/calcular');

beforeEach(() => principal.query.mockReset());

test('o catálogo não tem problema de consistência', () => {
	expect(catalogo.conferir()).toEqual([]);
});

test('os três perfis têm modelo, com indicadores nos quatro níveis', () => {
	expect(catalogo.PERFIS_DISPONIVEIS).toEqual(['INDUSTRIA', 'DISTRIBUICAO', 'ASSINATURA']);
	for (const perfil of catalogo.PERFIS_DISPONIVEIS) {
		const lista = catalogo.doPerfil(perfil);
		expect(lista.length).toBeGreaterThan(20);
		for (const nivel of catalogo.NIVEIS) expect(lista.some((i) => i.nivel === nivel)).toBe(true);
		// A ordem do modelo vai da diretoria para a operação
		const ordem = lista.map((i) => catalogo.NIVEIS.indexOf(i.nivel));
		expect(ordem).toEqual([...ordem].sort((a, b) => a - b));
	}
	expect(() => catalogo.doPerfil('VAREJO')).toThrow(/sem modelo/);
});

test('todo indicador tem cálculo ou diz por que está pendente', () => {
	const todos = catalogo.todos();
	expect(todos.length).toBeGreaterThan(80);
	for (const i of todos) {
		if (i.calculo === null) expect(typeof i.pendente === 'string' && i.pendente.trim().length > 10).toBe(true);
		else {
			expect(typeof i.calculo).toBe('function');
			expect(i.pendente).toBeUndefined();
		}
	}
	for (const perfil of catalogo.PERFIS_DISPONIVEIS) {
		for (const i of catalogo.doPerfil(perfil)) {
			expect(i.nome).toBeTruthy();
			expect(i.calculo === null || typeof i.calculo === 'function').toBe(true);
		}
	}
});

test('os indicadores comuns (satisfação e pessoas) entram nos três perfis; só a rotatividade tem cálculo', () => {
	const comuns = ['satisfacao_clientes_nps', 'rotatividade_equipe', 'satisfacao_equipe_enps', 'faltas_afastamentos', 'horas_treinamento_por_pessoa',
		'insatisfeitos_retorno_2_dias', 'avaliacoes_desempenho_no_prazo', 'treinamentos_concluidos_no_prazo', 'pesquisas_enviadas_apos_entrega'];
	for (const perfil of catalogo.PERFIS_DISPONIVEIS) {
		const chaves = catalogo.doPerfil(perfil).map((i) => i.chave);
		for (const c of comuns) expect(chaves).toContain(c);
	}
	for (const c of comuns) expect(typeof catalogo.indicador(c).calculo).toBe(c === 'rotatividade_equipe' ? 'function' : 'object');
});

test('o mesmo indicador em dois perfis é um item só da biblioteca', () => {
	const industria = catalogo.doPerfil('INDUSTRIA').find((i) => i.chave === 'receita_liquida');
	const distribuicao = catalogo.doPerfil('DISTRIBUICAO').find((i) => i.chave === 'receita_liquida');
	expect(industria.calculo).toBe(distribuicao.calculo);
	expect(catalogo.todos().filter((i) => i.chave === 'receita_liquida')).toHaveLength(1);
});

test('conferir() acusa a influência para um indicador de um nível abaixo', () => {
	const modelo = require('../../services/bi/planejamento/perfis/industria');
	const item = modelo.find((i) => i.chave === 'receita_liquida');
	const antes = item.influencia;
	item.influencia = { cobrancas_no_prazo: 150 };
	try {
		const problemas = catalogo.conferir().join('\n');
		expect(problemas).toMatch(/receita_liquida > cobrancas_no_prazo: influencia um indicador de um nível abaixo/);
		expect(problemas).toMatch(/peso fora de 0 a 100/);
	} finally {
		item.influencia = antes;
	}
	expect(catalogo.conferir()).toEqual([]);
});

test('calcular: filtra pela empresa e pelo período com parâmetros, e o erro de um indicador não derruba os demais', async () => {
	principal.query.mockImplementation(async (sql) => {
		if (/usuario_filial/.test(sql)) throw new Error('falha simulada');
		return [{}];
	});
	const chaves = ['receita_liquida', 'rotatividade_equipe', 'satisfacao_clientes_nps', 'inadimplencia_30_dias'];
	const r = await calcular({ perfil: 'INDUSTRIA', filial: 3, inicio: '2026-11-01', fim: '2026-11-30', chaves });
	// Na ordem do modelo do perfil, não na ordem pedida
	expect(r.map((x) => x.chave)).toEqual(['receita_liquida', 'satisfacao_clientes_nps', 'inadimplencia_30_dias', 'rotatividade_equipe']);
	const de = Object.fromEntries(r.map((x) => [x.chave, x]));
	expect(de.rotatividade_equipe).toEqual({ chave: 'rotatividade_equipe', valor: null, erro: 'falha simulada' });
	expect(de.satisfacao_clientes_nps).toEqual({ chave: 'satisfacao_clientes_nps', valor: null }); // pendente: não consulta
	expect(de.receita_liquida.erro).toBeUndefined();
	expect(de.inadimplencia_30_dias).toEqual({ chave: 'inadimplencia_30_dias', valor: null }); // sem carteira: sem base
	expect(principal.query.mock.calls.length).toBeGreaterThan(2);
	for (const [sql, opcoes] of principal.query.mock.calls) {
		expect(opcoes.replacements).toMatchObject({ filial: 3, inicio: '2026-11-01', fim: '2026-11-30' });
		expect(sql).toMatch(/:filial/);
		expect(sql).toMatch(/demo_(principal|publico|financeiro)/);
		// Nenhum valor do período ou da empresa escrito direto no SQL
		expect(sql).not.toMatch(/2026-11/);
		expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|ALTER|REPLACE)/i);
	}
});

test('calcular: no máximo 4 indicadores ao mesmo tempo e todos os do perfil respondem', async () => {
	let rodando = 0;
	let pico = 0;
	principal.query.mockImplementation(async () => {
		rodando++;
		pico = Math.max(pico, rodando);
		await new Promise((ok) => setTimeout(ok, 1));
		rodando--;
		return [{}];
	});
	for (const perfil of catalogo.PERFIS_DISPONIVEIS) {
		const r = await calcular({ perfil, filial: 1, inicio: '2026-11-01', fim: '2026-11-30' });
		expect(r.map((x) => x.chave)).toEqual(catalogo.doPerfil(perfil).map((i) => i.chave));
		for (const x of r) expect(x.valor === null || Number.isFinite(x.valor)).toBe(true);
	}
	expect(SIMULTANEOS).toBe(4);
	// Um indicador pode fazer consultas em paralelo; o limite é de indicadores, por isso a folga
	expect(pico).toBeLessThanOrEqual(SIMULTANEOS * 4);
});

test('calcular recusa empresa, período ou perfil inválidos', async () => {
	await expect(calcular({ perfil: 'INDUSTRIA', filial: 0, inicio: '2026-11-01', fim: '2026-11-30' })).rejects.toThrow(/empresa/);
	await expect(calcular({ perfil: 'INDUSTRIA', filial: 1, inicio: '2026-11-30', fim: '2026-11-01' })).rejects.toThrow(/período/);
	await expect(calcular({ perfil: 'INDUSTRIA', filial: 1, inicio: '30/11/2026', fim: '2026-11-30' })).rejects.toThrow(/período/);
	await expect(calcular({ perfil: 'VAREJO', filial: 1, inicio: '2026-11-01', fim: '2026-11-30' })).rejects.toThrow(/sem modelo/);
	expect(principal.query).not.toHaveBeenCalled();
});
