const { simular, caminhoCritico, dias } = require('../../utils/cronograma');

const t = (id, ini, fim, extra = {}) => ({ id, pai_id: null, tipo: 'T', situacao: 'A', titulo: `T${id}`, inicio_previsto: ini, fim_previsto: fim, ...extra });
const dep = (pred, suc, tipo = 'TI', defasagem = 0) => ({ predecessora_id: pred, tarefa_id: suc, tipo, defasagem_dias: defasagem });
const porId = (r) => Object.fromEntries(r.alteracoes.map((a) => [a.id, a]));

describe('cronograma.simular', () => {
	test('empurra a sucessora término → início para o dia seguinte', () => {
		const r = simular([t(1, '2026-12-01', '2026-12-03'), t(2, '2026-12-04', '2026-12-05')], [dep(1, 2)], 1, '2026-12-01', '2026-12-05');
		const a = porId(r);
		expect(r.erros).toEqual([]);
		expect(a[1].papel).toBe('movida');
		expect(a[2]).toMatchObject({ papel: 'sucessora', inicio: '2026-12-06', fim: '2026-12-07', dias: 2 });
	});

	test('não puxa a sucessora para trás', () => {
		const r = simular([t(1, '2026-12-01', '2026-12-03'), t(2, '2026-12-10', '2026-12-11')], [dep(1, 2)], 1, '2026-12-01', '2026-12-05');
		expect(r.alteracoes.map((a) => a.id)).toEqual([1]);
	});

	test('respeita a defasagem e os quatro tipos', () => {
		const base = [t(1, '2026-12-01', '2026-12-03'), t(2, '2026-12-01', '2026-12-02'), t(3, '2026-12-01', '2026-12-02'), t(4, '2026-12-01', '2026-12-02'), t(5, '2026-12-01', '2026-12-10')];
		const r = simular(base, [dep(1, 2, 'TI', 2), dep(1, 3, 'II', 3), dep(1, 4, 'TT', 1), dep(1, 5, 'IT', 12)], 1, '2026-12-02', '2026-12-04');
		const a = porId(r);
		expect(a[2]).toMatchObject({ inicio: '2026-12-07', fim: '2026-12-08' }); // fim 04 + 1 + 2
		expect(a[3]).toMatchObject({ inicio: '2026-12-05', fim: '2026-12-06' }); // início 02 + 3
		expect(a[4]).toMatchObject({ inicio: '2026-12-04', fim: '2026-12-05' }); // fim 04 + 1
		expect(a[5]).toMatchObject({ fim: '2026-12-14' }); // início 02 + 12
	});

	test('propaga em cadeia e não move concluídas', () => {
		const r = simular([t(1, '2026-12-01', '2026-12-02'), t(2, '2026-12-03', '2026-12-04'), t(3, '2026-12-05', '2026-12-05'), t(4, '2026-12-03', '2026-12-03', { situacao: 'C' })],
			[dep(1, 2), dep(2, 3), dep(1, 4)], 1, '2026-12-01', '2026-12-04');
		const a = porId(r);
		expect(a[2]).toMatchObject({ inicio: '2026-12-05', fim: '2026-12-06' });
		expect(a[3]).toMatchObject({ inicio: '2026-12-07', fim: '2026-12-07' });
		expect(a[4]).toBeUndefined();
	});

	test('mãe sucessora empurra as subtarefas abertas e a mãe é recalculada', () => {
		const tarefas = [
			t(1, '2026-12-01', '2026-12-02'),
			t(10, '2026-12-03', '2026-12-06'),
			t(11, '2026-12-03', '2026-12-04', { pai_id: 10 }),
			t(12, '2026-12-05', '2026-12-06', { pai_id: 10 }),
		];
		const r = simular(tarefas, [dep(1, 10)], 1, '2026-12-01', '2026-12-03');
		const a = porId(r);
		expect(a[11]).toMatchObject({ inicio: '2026-12-04', fim: '2026-12-05', papel: 'sucessora' });
		expect(a[12]).toMatchObject({ inicio: '2026-12-06', fim: '2026-12-07' });
		expect(a[10]).toMatchObject({ inicio: '2026-12-04', fim: '2026-12-07', papel: 'mae' });
	});

	test('subtarefa movida faz a sucessora da mãe andar', () => {
		const tarefas = [
			t(10, '2026-12-01', '2026-12-04'),
			t(11, '2026-12-01', '2026-12-04', { pai_id: 10 }),
			t(20, '2026-12-05', '2026-12-05'),
		];
		const r = simular(tarefas, [dep(10, 20)], 11, '2026-12-02', '2026-12-06');
		expect(porId(r)[20]).toMatchObject({ inicio: '2026-12-07' });
	});

	test('marco usa uma data só; erros para mãe, concluída e datas invertidas', () => {
		const r = simular([t(1, null, '2026-12-05', { tipo: 'M' }), t(2, '2026-12-06', '2026-12-06')], [dep(1, 2)], 1, null, '2026-12-08');
		expect(porId(r)[1]).toMatchObject({ inicio: '2026-12-08', fim: '2026-12-08' });
		expect(porId(r)[2]).toMatchObject({ inicio: '2026-12-09' });
		const maes = [t(10, '2026-12-01', '2026-12-02'), t(11, '2026-12-01', '2026-12-02', { pai_id: 10 }), t(12, '2026-12-01', '2026-12-02', { situacao: 'C' })];
		expect(simular(maes, [], 10, '2026-12-01', '2026-12-03').erros[0]).toMatch(/subtarefas/);
		expect(simular(maes, [], 12, '2026-12-01', '2026-12-03').erros[0]).toMatch(/concluída/);
		expect(simular(maes, [], 11, '2026-12-05', '2026-12-03').erros[0]).toMatch(/antes do início/);
	});

	test('avisa quando a tarefa movida fica antes da predecessora', () => {
		const r = simular([t(1, '2026-12-01', '2026-12-05'), t(2, '2026-12-06', '2026-12-07')], [dep(1, 2)], 2, '2026-12-03', '2026-12-04');
		expect(r.avisos.length).toBe(1);
	});
});

describe('cronograma.caminhoCritico', () => {
	test('cadeia mais longa é crítica e a paralela tem folga', () => {
		const tarefas = [t(1, '2026-12-01', '2026-12-03'), t(2, '2026-12-04', '2026-12-10'), t(3, '2026-12-04', '2026-12-05'), t(4, '2026-12-11', '2026-12-11', { tipo: 'M' })];
		const r = caminhoCritico(tarefas, [dep(1, 2), dep(1, 3), dep(2, 4), dep(3, 4)]);
		expect(r.get(1)).toEqual({ folga: 0, critica: true });
		expect(r.get(2).critica).toBe(true);
		expect(r.get(3)).toEqual({ folga: 5, critica: false });
		expect(r.get(4).critica).toBe(true);
	});

	test('tarefa sem sucessora que termina antes do fim do projeto tem folga; concluída nunca é crítica', () => {
		const r = caminhoCritico([t(1, '2026-12-01', '2026-12-10'), t(2, '2026-12-01', '2026-12-03'), t(3, '2026-12-01', '2026-12-10', { situacao: 'C' })], []);
		expect(r.get(1).critica).toBe(true);
		expect(r.get(2).folga).toBe(7);
		expect(r.get(3).critica).toBe(false);
	});
});

test('dias inclusivos', () => {
	expect(dias('2026-12-30', '2027-01-02')).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
});
