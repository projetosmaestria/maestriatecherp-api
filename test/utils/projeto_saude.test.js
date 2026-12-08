/*
 * Saúde e indicadores dos projetos (utils/projeto_saude.js, gestão de projetos etapa 6, decisões 1 a 5, 7 e 14):
 * cada regra da saúde e o motivo em texto (com e sem os nomes das tarefas), os limites de 10 e 20 p.p., a comparação de
 * horas em minutos (sem erro de vírgula flutuante), o burndown nos modos horas e tarefas (diário, por semana, restante
 * só até hoje, linha ideal) e as expressões SQL (saúde com as mesmas regras e as derivadas por projeto).
 *
 * Coerência SQL × JS no banco do demo (opcional): com SAUDE_DEMO_DB=1 (e DB_HOST/DB_PORT do MySQL do demo; usuário e
 * senha do .env), roda as derivadas e o CASE da saúde sobre os bancos demo_* e confere, projeto a projeto, que o CASE
 * em SQL dá a mesma saúde que classificar() em JS e que o % físico do SQL é o ponderado pelas horas das tarefas raiz
 * (sem horas, média simples; sem tarefas, atividades concluídas ÷ total) calculado aqui a partir das linhas.
 *   SAUDE_DEMO_DB=1 DB_HOST=127.0.0.1 DB_PORT=3307 npx jest test/utils/projeto_saude
 * Rodar: npx jest test/utils/projeto_saude
 */
jest.mock('../../utils/banco_empresa', () => ({
	...jest.requireActual('../../utils/banco_empresa'),
	banco: (n) => `\`${process.env.SAUDE_DEMO_DB ? 'demo' : 'teste'}_${n}\``,
	porEmpresa: (f) => { const v = f(); return () => v; },
}));

const S = require('../../utils/projeto_saude');

const HOJE = '2026-12-08';
const base = (extra = {}) => ({
	hoje: HOJE, fim_real: null, fim_estimado: '2027-01-31', tarefas: 5, tarefas_vencidas: 0, tarefa_vencida_desde: null, tarefa_vencida_titulo: null,
	marcos_vencidos: 0, marco_vencido_desde: null, marco_vencido_titulo: null, fisico: 50, tempo: 50,
	horas_previstas: 0, minutos: 0, custo_estimado: 0, custo_realizado: 0, financeiro: null, ...extra,
});

describe('classificar: regras da saúde (decisão 3) e motivo (decisão 4)', () => {
	test('limites fixos de 10 e 20 p.p. (decisão 5)', () => {
		expect(S.LIMITE_ATENCAO).toBe(10);
		expect(S.LIMITE_ATRASO).toBe(20);
		expect(S.SITUACOES.map((s) => s.valor)).toEqual(['atrasado', 'atencao', 'no_prazo', 'sem_cronograma', 'concluido']);
	});

	test('concluído quando há fim real, mesmo com atrasos', () => {
		const r = S.classificar(base({ fim_real: '2026-11-06', fim_estimado: '2026-10-01', marcos_vencidos: 2 }));
		expect(r).toEqual({ situacao: 'concluido', motivo: 'Concluído em 06/11/2026', motivos: ['Concluído em 06/11/2026'] });
	});

	test('sem cronograma: sem fim estimado e sem tarefas; com tarefas deixa de ser', () => {
		expect(S.classificar(base({ fim_estimado: null, tarefas: 0, fisico: 0, tempo: null })).situacao).toBe('sem_cronograma');
		expect(S.classificar(base({ fim_estimado: null, tarefas: 0 })).motivo).toBe('Sem fim estimado e sem tarefas');
		expect(S.classificar(base({ fim_estimado: null, tarefas: 1, tempo: null })).situacao).toBe('no_prazo');
	});

	test('atrasado pelo fim estimado vencido (o dia de hoje ainda não venceu)', () => {
		const r = S.classificar(base({ fim_estimado: '2026-12-03' }));
		expect(r.situacao).toBe('atrasado');
		expect(r.motivo).toBe('Fim estimado vencido há 5 dias (03/12/2026)');
		expect(S.classificar(base({ fim_estimado: '2026-12-07' })).motivo).toBe('Fim estimado vencido há 1 dia (07/12/2026)');
		expect(S.classificar(base({ fim_estimado: HOJE })).situacao).toBe('no_prazo');
	});

	test('atrasado por marco vencido aberto, com o nome só para quem vê as tarefas', () => {
		const comNome = S.classificar(base({ marcos_vencidos: 1, marco_vencido_desde: '2026-12-05', marco_vencido_titulo: 'Inauguração das lojas' }));
		expect(comNome.situacao).toBe('atrasado');
		expect(comNome.motivo).toBe('Marco "Inauguração das lojas" vencido há 3 dias');
		expect(S.classificar(base({ marcos_vencidos: 1, marco_vencido_desde: '2026-12-05' })).motivo).toBe('1 marco vencido há 3 dias');
		expect(S.classificar(base({ marcos_vencidos: 3, marco_vencido_desde: '2026-12-01' })).motivo).toBe('3 marcos vencidos (o mais antigo há 7 dias)');
		expect(S.classificar(base({ marcos_vencidos: 2, marco_vencido_desde: '2026-12-05', marco_vencido_titulo: 'Entrega' })).motivo)
			.toBe('Marco "Entrega" vencido há 3 dias e mais 1 marco vencido');
	});

	test('físico × tempo: até 10 p.p. no prazo, acima de 10 atenção, acima de 20 atrasado (em décimos, sem erro de arredondamento)', () => {
		expect(S.classificar(base({ fisico: 40, tempo: 50 })).situacao).toBe('no_prazo');
		expect(S.classificar(base({ fisico: 39.9, tempo: 50 })).situacao).toBe('atencao');
		expect(S.classificar(base({ fisico: 30, tempo: 50 })).situacao).toBe('atencao');
		expect(S.classificar(base({ fisico: 30.1, tempo: 50.1 })).situacao).toBe('atencao'); // 50.1 − 30.1 em vírgula flutuante passa de 20
		expect(S.classificar(base({ fisico: 29.9, tempo: 50 })).situacao).toBe('atrasado');
		expect(S.classificar(base({ fisico: 50, tempo: 71.4 })).motivo).toBe('Avanço físico de 50% com 71,4% do prazo decorrido (21,4 p.p. abaixo)');
		// Sem físico ou sem tempo, a regra não se aplica
		expect(S.classificar(base({ fisico: null, tempo: 90 })).situacao).toBe('no_prazo');
		expect(S.classificar(base({ fisico: 0, tempo: null })).situacao).toBe('no_prazo');
	});

	test('atenção por tarefa vencida aberta (com e sem o nome)', () => {
		const r = S.classificar(base({ tarefas_vencidas: 1, tarefa_vencida_desde: '2026-12-07', tarefa_vencida_titulo: 'Orçamento das esquadrias' }));
		expect(r.situacao).toBe('atencao');
		expect(r.motivo).toBe('Tarefa "Orçamento das esquadrias" vencida há 1 dia');
		expect(S.classificar(base({ tarefas_vencidas: 1, tarefa_vencida_desde: '2026-12-07' })).motivo).toBe('1 tarefa vencida há 1 dia');
		expect(S.classificar(base({ tarefas_vencidas: 4, tarefa_vencida_desde: '2026-12-01' })).motivo).toBe('4 tarefas vencidas (a mais antiga há 7 dias)');
	});

	test('atenção por horas apontadas acima das previstas (comparadas em minutos)', () => {
		const r = S.classificar(base({ horas_previstas: 4, minutos: 360 }));
		expect(r.situacao).toBe('atencao');
		expect(r.motivo).toBe('Horas apontadas (6h) acima das previstas (4h)');
		expect(S.classificar(base({ horas_previstas: 4, minutos: 240 })).situacao).toBe('no_prazo');
		// 40,3 h = 2.418 min: 2.418 minutos não passam (em vírgula flutuante, 40,3 × 60 dá 2417,999…)
		expect(S.classificar(base({ horas_previstas: 40.3, minutos: 2418 })).situacao).toBe('no_prazo');
		expect(S.classificar(base({ horas_previstas: 40.3, minutos: 2419 })).motivo).toBe('Horas apontadas (40h19) acima das previstas (40h18)');
		expect(S.classificar(base({ horas_previstas: 0, minutos: 600 })).situacao).toBe('no_prazo');
	});

	test('atenção por custo realizado acima do estimado, sem valores no texto', () => {
		const r = S.classificar(base({ custo_estimado: 8000, custo_realizado: 9500, financeiro: 118.8 }));
		expect(r.situacao).toBe('atencao');
		expect(r.motivo).toBe('Custo realizado acima do estimado (118,8% do estimado)');
		expect(S.classificar(base({ custo_estimado: 0, custo_realizado: 9500 })).situacao).toBe('no_prazo');
		expect(S.classificar(base({ custo_estimado: 8000, custo_realizado: 8000 })).situacao).toBe('no_prazo');
	});

	test('atrasado prevalece; motivos traz todos os sinais, o principal primeiro', () => {
		const r = S.classificar(base({
			fim_estimado: '2026-12-03', fisico: 50.6, tempo: 110, tarefas_vencidas: 1, tarefa_vencida_desde: '2026-12-06',
			tarefa_vencida_titulo: 'Treinamento', horas_previstas: 4, minutos: 300,
		}));
		expect(r.situacao).toBe('atrasado');
		expect(r.motivos).toEqual([
			'Fim estimado vencido há 5 dias (03/12/2026)',
			'Avanço físico de 50,6% com 110% do prazo decorrido (59,4 p.p. abaixo)',
			'Tarefa "Treinamento" vencida há 2 dias',
			'Horas apontadas (5h) acima das previstas (4h)',
		]);
	});

	test('no prazo: o texto mostra o avanço ou o fim estimado', () => {
		expect(S.classificar(base({ fisico: 45, tempo: 50 })).motivo).toBe('Avanço físico de 45% com 50% do prazo decorrido');
		expect(S.classificar(base({ fisico: null, tempo: 57.1 })).motivo).toBe('Dentro do prazo (fim estimado em 31/01/2027)');
		expect(S.classificar(base({ fim_estimado: null, fisico: null, tempo: null })).motivo).toBe('Sem atrasos nem alertas');
	});

	test('componentes(): números do SQL normalizados (vazios viram null ou 0)', () => {
		const c = S.componentes({
			sd_fim_real: null, sd_fim_estimado: '2026-12-03', sd_tarefas: '9', sd_fisico: '50.6', sd_tempo: '110.0', sd_financeiro: null,
			sd_horas_previstas: '136.00', sd_minutos: '6600', sd_custo_estimado: '195740.00', sd_custo_realizado: '13460.15',
			sd_proximo_marco_id: 9, sd_proximo_marco_titulo: 'Inauguração', sd_proximo_marco_data: '2026-12-28', sd_desvio_base: 0, sd_saude: 'atrasado',
		}, HOJE);
		expect(c).toMatchObject({ fim_estimado: '2026-12-03', tarefas: 9, fisico: 50.6, tempo: 110, financeiro: null, horas_previstas: 136, minutos: 6600, desvio_base: 0, saude_sql: 'atrasado' });
	});
});

describe('montarBurndown (decisão 7)', () => {
	test('modo horas: restante = previstas − apontadas até o dia, só até hoje; ideal linear até o fim', () => {
		const b = S.montarBurndown({
			modo: 'horas', inicio: '2026-12-01', fim: '2026-12-11', hoje: '2026-12-05', total: 100,
			consumo: [{ data: '2026-11-28', valor: 10 }, { data: '2026-12-02', valor: 20 }, { data: '2026-12-04', valor: 5.5 }],
		});
		expect(b.agrupamento).toBe('dia');
		expect(b.pontos).toHaveLength(11);
		expect(b.pontos[0]).toEqual({ data: '2026-12-01', restante: 90, ideal: 100 }); // o lançamento antes do início conta no 1º ponto
		expect(b.pontos[1]).toEqual({ data: '2026-12-02', restante: 70, ideal: 90 });
		expect(b.pontos[4]).toEqual({ data: '2026-12-05', restante: 64.5, ideal: 60 });
		expect(b.pontos[5].restante).toBeNull(); // depois de hoje não há realizado
		expect(b.pontos[10]).toEqual({ data: '2026-12-11', restante: null, ideal: 0 });
	});

	test('apontado acima do previsto não fica negativo; fim vencido estende até hoje', () => {
		const b = S.montarBurndown({ modo: 'horas', inicio: '2026-12-01', fim: '2026-12-03', hoje: '2026-12-05', total: 10, consumo: [{ data: '2026-12-02', valor: 12 }] });
		expect(b.pontos.map((p) => p.data)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']);
		expect(b.pontos.map((p) => p.restante)).toEqual([10, 0, 0, 0, 0]);
		expect(b.pontos.map((p) => p.ideal)).toEqual([10, 5, 0, 0, 0]);
	});

	test('modo tarefas: tarefas abertas por dia pelas datas de conclusão', () => {
		const b = S.montarBurndown({ modo: 'tarefas', inicio: '2026-12-01', fim: '2026-12-05', hoje: '2026-12-04', total: 4, consumo: [{ data: '2026-12-02', valor: 1 }, { data: '2026-12-04', valor: 2 }] });
		expect(b.modo).toBe('tarefas');
		expect(b.pontos.map((p) => p.restante)).toEqual([4, 3, 3, 1, null]);
		expect(b.pontos.map((p) => p.ideal)).toEqual([4, 3, 2, 1, 0]);
	});

	test('projeto longo: por semana (até ~400 pontos), sempre com o último dia e hoje', () => {
		const b = S.montarBurndown({ modo: 'horas', inicio: '2025-01-01', fim: '2027-06-30', hoje: '2026-12-08', total: 1000, consumo: [] });
		expect(b.agrupamento).toBe('semana');
		expect(b.pontos.length).toBeLessThanOrEqual(S.MAX_PONTOS + 2);
		expect(b.pontos[b.pontos.length - 1].data).toBe('2027-06-30');
		expect(b.pontos.some((p) => p.data === '2026-12-08')).toBe(true);
	});

	test('sem total (sem horas e sem tarefas): sem pontos; sem fim: ideal null', () => {
		expect(S.montarBurndown({ modo: 'tarefas', inicio: '2026-12-01', fim: '2026-12-10', hoje: HOJE, total: 0 }).pontos).toEqual([]);
		const b = S.montarBurndown({ modo: 'tarefas', inicio: '2026-12-06', fim: null, hoje: HOJE, total: 2 });
		expect(b.pontos.map((p) => p.ideal)).toEqual([null, null, null]);
	});
});

describe('expressões SQL', () => {
	test('saúde em SQL com as mesmas regras e limites; horas em minutos; universo em acompanhamento', () => {
		const e = S.expressoes("'2026-12-08'");
		expect(e.saude).toMatch(/WHEN .*DATA_FIM_REAL.* THEN 'concluido'/s);
		expect(e.saude).toMatch(/THEN 'sem_cronograma'/);
		expect(e.saude).toContain(`- ${S.LIMITE_ATRASO}) THEN 'atrasado'`);
		expect(e.saude).toContain(`- ${S.LIMITE_ATENCAO})`);
		expect(e.saude).toContain('COALESCE(sda.minutos, 0) * 100 > ROUND(sdt.horas_previstas * 100) * 60');
		expect(e.em_acompanhamento).toContain('INTERVAL 12 MONTH');
		expect(e.saude_ordem).toMatch(/^FIELD\(/);
	});

	test('derivadas por projeto: um projeto só, rejeitadas e canceladas fora, pago nas empresas liberadas', () => {
		const d = S.derivadas({ hoje: "'2026-12-08'", codigo: 12, condPago: ' AND x.FILIAL IN (1)' });
		expect(d.sdt).toContain('t.PROJETO_ID = 12');
		expect(d.sdt).toContain("t.PAI_ID IS NULL AND t.SITUACAO <> 'X'");
		expect(d.sda).toContain("a.SITUACAO <> 'R'");
		expect(d.sdp).toContain('x.FILIAL IN (1)');
		expect(d.sdb).toContain('MAX(NUMERO)');
		expect(S.juntar({ hoje: "'2026-12-08'" })).toMatch(/LEFT JOIN \(.*\) sdt ON sdt\.projeto = projeto\.ID_PROJETO/s);
	});
});

// ------------------------------------------------------------------------------------------------
// Coerência SQL × JS no banco do demo (opcional)
// ------------------------------------------------------------------------------------------------
const noDemo = process.env.SAUDE_DEMO_DB ? describe : describe.skip;
noDemo('coerência SQL × JS no banco do demo (SAUDE_DEMO_DB=1)', () => {
	let con;
	beforeAll(async () => {
		const fs = require('fs');
		const ler = (k) => ((fs.readFileSync(`${__dirname}/../../.env`, 'utf8').match(new RegExp(`^${k}=(.*)$`, 'm')) || [])[1] || '').trim().replace(/^['"]|['"]$/g, '');
		con = await require('mysql2/promise').createConnection({
			host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3307), user: ler('DB_USER'), password: ler('DB_PASSWORD'),
		});
	});
	afterAll(async () => { if (con) await con.end(); });

	test('saúde do CASE em SQL = classificar() em JS e % físico ponderado, em todos os projetos', async () => {
		const h = S._interno.hojeSp();
		const hoje = `'${h}'`;
		const [linhas] = await con.query(`SELECT projeto.ID_PROJETO codigo, ${S.colunasComponentes(hoje, '1 = 1')}
			FROM demo_publico.projeto projeto${S.juntar({ hoje })} WHERE projeto.ID_PROJETO > 0`);
		const [tarefas] = await con.query('SELECT PROJETO_ID p, PAI_ID pai, SITUACAO s, HORAS_PREVISTAS h, PERCENTUAL pc FROM demo_publico.projeto_tarefa');
		const [atividades] = await con.query("SELECT LIG_ID_PROJETO p, COUNT(*) total, SUM(DATA_FIM_REAL IS NOT NULL AND DATA_FIM_REAL > '1900-01-01') concl FROM demo_publico.projeto_atividades GROUP BY LIG_ID_PROJETO");
		expect(linhas.length).toBeGreaterThan(0);
		const vistas = new Set();
		for (const l of linhas) {
			const c = S.componentes(l, h);
			expect({ codigo: l.codigo, saude: S.classificar(c).situacao }).toEqual({ codigo: l.codigo, saude: l.sd_saude });
			vistas.add(l.sd_saude);
			// % físico de referência: raízes não canceladas ponderadas pelas horas; sem horas, média; sem tarefas, atividades
			const raizes = tarefas.filter((t) => t.p === l.codigo && t.pai === null && t.s !== 'X');
			const horas = raizes.reduce((s, t) => s + Number(t.h || 0), 0);
			const at = atividades.find((a) => a.p === l.codigo);
			let ref = null;
			if (raizes.length) ref = horas > 0 ? raizes.reduce((s, t) => s + Number(t.h || 0) * Number(t.pc), 0) / horas : raizes.reduce((s, t) => s + Number(t.pc), 0) / raizes.length;
			else if (at && Number(at.total)) ref = (Number(at.concl) * 100) / Number(at.total);
			expect({ codigo: l.codigo, fisico: c.fisico }).toEqual({ codigo: l.codigo, fisico: ref === null ? null : Math.round(ref * 10) / 10 });
		}
		// O demo tem um caso de cada saúde (demo/dados/projeto_saude.js)
		expect([...vistas].sort()).toEqual(['atencao', 'atrasado', 'concluido', 'no_prazo', 'sem_cronograma']);
	});
});
