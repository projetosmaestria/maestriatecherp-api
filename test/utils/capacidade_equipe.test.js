// Carga da equipe = horas que faltam (gestão de projetos, etapa 5, decisão 12) — utils/capacidade_equipe.js distribuir()
jest.mock('../../databases/sq_publico', () => ({ query: jest.fn() }));
jest.mock('../../utils/banco_empresa', () => ({ banco: (b) => `demo_${b}` }));
jest.mock('../../utils/parametros_web', () => ({ ler: jest.fn() }));

const { distribuir } = require('../../utils/capacidade_equipe');

// Capacidade de 8h nos dias úteis (seg a sex) e 0 no fim de semana, para os colaboradores pedidos
function cap(ids, inicio, fim, excecoes = {}) {
	const m = new Map();
	for (const c of ids) {
		const dias = new Map();
		for (let d = new Date(`${inicio}T00:00:00Z`); d <= new Date(`${fim}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) {
			const data = d.toISOString().slice(0, 10);
			const util = ![0, 6].includes(d.getUTCDay());
			dias.set(data, { minutos: excecoes[`${c}:${data}`] ?? (util ? 480 : 0) });
		}
		m.set(c, dias);
	}
	return m;
}
const minutosDe = (r, c) => [...(r.dias.get(c) || new Map()).entries()].map(([d, x]) => [d, x.minutos]);
// Quarta-feira 09/12/2026
const HOJE = '2026-12-09';

describe('capacidade_equipe.distribuir (horas que faltam)', () => {
	test('espalha previstas − apontadas nos dias úteis de hoje até o prazo', () => {
		// 20h previstas, 8h apontadas → faltam 12h em qua, qui, sex (o início 07/12 já passou)
		const r = distribuir({
			tarefas: [{ id: 1, projeto_id: 5, responsavel_id: 10, horas: 20, inicio: '2026-12-07', fim: '2026-12-13' }],
			apontadas: [{ tarefa: 1, colaborador: 10, minutos: 480 }],
			cap: cap([10], '2026-12-07', '2026-12-13'), ids: [10], hoje: HOJE, inicio: '2026-12-07', fim: '2026-12-13',
		});
		expect(minutosDe(r, 10)).toEqual([['2026-12-09', 240], ['2026-12-10', 240], ['2026-12-11', 240]]);
		expect(r.partes).toEqual([expect.objectContaining({ tarefa: 1, colaborador: 10, papel: 'R', faltam: 720, atrasada: false })]);
	});

	test('tarefa com tudo apontado (ou mais) não gera carga', () => {
		const r = distribuir({
			tarefas: [{ id: 1, projeto_id: 5, responsavel_id: 10, horas: 4, inicio: HOJE, fim: HOJE }],
			apontadas: [{ tarefa: 1, colaborador: 10, minutos: 300 }],
			cap: cap([10], HOJE, HOJE), ids: [10], hoje: HOJE, inicio: HOJE, fim: HOJE,
		});
		expect(minutosDe(r, 10)).toEqual([]);
		expect(r.partes).toEqual([]);
	});

	test('tarefa atrasada põe tudo o que falta em hoje e vem marcada', () => {
		const r = distribuir({
			tarefas: [{ id: 2, projeto_id: 5, responsavel_id: 10, horas: 6, inicio: '2026-11-30', fim: '2026-12-04' }],
			apontadas: [{ tarefa: 2, colaborador: 10, minutos: 120 }],
			cap: cap([10], '2026-11-30', '2026-12-31'), ids: [10], hoje: HOJE, inicio: '2026-12-07', fim: '2026-12-31',
		});
		expect(minutosDe(r, 10)).toEqual([[HOJE, 240]]);
		expect(r.dias.get(10).get(HOJE).tarefas[0]).toMatchObject({ id: 2, atrasada: true });
		expect(r.partes[0]).toMatchObject({ faltam: 240, atrasada: true });
	});

	test('auxiliar fica com as horas alocadas menos o que apontou; o responsável com o resto', () => {
		// 16h previstas; auxiliar 20 com 6h alocadas e 2h apontadas; responsável apontou 4h → faltam 10h: aux 4h, resp 6h
		const r = distribuir({
			tarefas: [{ id: 3, projeto_id: 5, responsavel_id: 10, horas: 16, inicio: HOJE, fim: '2026-12-10' }],
			auxiliares: [{ tarefa: 3, colaborador: 20, horas: 6 }],
			apontadas: [{ tarefa: 3, colaborador: 20, minutos: 120 }, { tarefa: 3, colaborador: 10, minutos: 240 }],
			cap: cap([10, 20], HOJE, '2026-12-10'), ids: [10, 20], hoje: HOJE, inicio: HOJE, fim: '2026-12-10',
		});
		expect(minutosDe(r, 20)).toEqual([[HOJE, 120], ['2026-12-10', 120]]);
		expect(minutosDe(r, 10)).toEqual([[HOJE, 180], ['2026-12-10', 180]]);
	});

	test('pula os dias sem capacidade (ausência) e começa no início quando ele é futuro', () => {
		const r = distribuir({
			tarefas: [{ id: 4, projeto_id: 5, responsavel_id: 10, horas: 8, inicio: '2026-12-14', fim: '2026-12-16' }],
			cap: cap([10], HOJE, '2026-12-16', { '10:2026-12-15': 0 }), ids: [10], hoje: HOJE, inicio: HOJE, fim: '2026-12-31',
		});
		expect(minutosDe(r, 10)).toEqual([['2026-12-14', 240], ['2026-12-16', 240]]);
	});

	test('sem nenhum dia com capacidade no prazo, espalha por todos os dias dele', () => {
		const r = distribuir({
			tarefas: [{ id: 5, projeto_id: 5, responsavel_id: 10, horas: 4, inicio: '2026-12-12', fim: '2026-12-13' }],
			cap: cap([10], HOJE, '2026-12-13'), ids: [10], hoje: HOJE, inicio: HOJE, fim: '2026-12-13',
		});
		expect(minutosDe(r, 10)).toEqual([['2026-12-12', 120], ['2026-12-13', 120]]);
	});

	test('só devolve os dias do período pedido e os colaboradores pedidos', () => {
		const r = distribuir({
			tarefas: [{ id: 6, projeto_id: 5, responsavel_id: 10, horas: 24, inicio: HOJE, fim: '2026-12-11' }],
			auxiliares: [{ tarefa: 6, colaborador: 30, horas: 3 }],
			cap: cap([10], HOJE, '2026-12-11'), ids: [10], hoje: HOJE, inicio: '2026-12-10', fim: '2026-12-10',
		});
		// 24h − 3h do auxiliar (fora da lista) = 21h em 3 dias = 7h/dia; só 10/12 no período
		expect(minutosDe(r, 10)).toEqual([['2026-12-10', 420]]);
		expect(r.dias.has(30)).toBe(false);
	});
});
