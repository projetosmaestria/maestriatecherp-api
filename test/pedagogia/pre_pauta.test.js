/*
 * Pré-pautas das turmas (services/pedagogia/pre_pauta.js), sem banco: distribuição pelos horários com as correções em
 * relação ao desktop (dois horários no mesmo dia, sobra com a carga certa e na hora certa, feriados, aulas mantidas,
 * sub-pacotes, término na última aula e limite de 2 anos).
 * Rodar: npx jest test/pedagogia/pre_pauta
 */
const { planejar, ErroPrePauta } = require('../../services/pedagogia/pre_pauta');

// 21/12/2026 é uma segunda-feira
const SEG = '2026-12-21';

describe('planejar', () => {
	test('distribui as disciplinas pela prioridade e grava o término na última aula', () => {
		const r = planejar({
			inicio: SEG,
			horarios: [{ dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '10:00', professor: 7 }, { dia: 'QUARTA-FEIRA', inicio: '08:00', fim: '10:00', professor: 8 }],
			disciplinas: [{ disciplina: 2, prioridade: 2, carga: 120 }, { disciplina: 1, prioridade: 1, carga: 240 }],
		});
		expect(r.aulas.map((a) => [a.data, a.hora, a.minutos, a.disciplina, a.professor])).toEqual([
			['2026-12-21', '08:00:00', 120, 1, 7],
			['2026-12-23', '08:00:00', 120, 1, 8],
			['2026-12-28', '08:00:00', 120, 2, 7],
		]);
		expect(r.termino).toBe('2026-12-28');
	});

	test('dois horários no mesmo dia geram duas aulas no dia', () => {
		const r = planejar({
			inicio: SEG,
			horarios: [{ dia: 'SEGUNDA-FEIRA', inicio: '13:00', fim: '15:00' }, { dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '10:00' }],
			disciplinas: [{ disciplina: 1, prioridade: 1, carga: 240 }],
		});
		expect(r.aulas.map((a) => [a.data, a.hora])).toEqual([['2026-12-21', '08:00:00'], ['2026-12-21', '13:00:00']]);
	});

	test('a sobra do horário vai para a próxima disciplina, na hora em que a anterior terminou e com a carga dela', () => {
		const r = planejar({
			inicio: SEG,
			horarios: [{ dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '11:00' }],
			disciplinas: [{ disciplina: 1, prioridade: 1, carga: 60 }, { disciplina: 2, prioridade: 2, carga: 300 }],
		});
		expect(r.aulas.map((a) => [a.data, a.hora, a.minutos, a.disciplina])).toEqual([
			['2026-12-21', '08:00:00', 60, 1],
			['2026-12-21', '09:00:00', 120, 2],
			['2026-12-28', '08:00:00', 180, 2],
		]);
	});

	test('pula feriados e horários já ocupados por aula lançada; a lançada desconta a carga, a manual não', () => {
		const r = planejar({
			inicio: SEG,
			horarios: [{ dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '10:00' }],
			disciplinas: [{ disciplina: 1, prioridade: 1, carga: 360 }],
			mantidas: [
				{ data: '2026-12-21', hora: '08:00', tempo: 120, disciplina: 1, manual: false },
				{ data: '2027-01-04', hora: '08:30', tempo: 60, disciplina: 1, manual: true },
			],
			feriados: [{ inicio: '2026-12-28', fim: '2026-12-28' }],
		});
		expect(r.aulas.map((a) => a.data)).toEqual(['2027-01-11', '2027-01-18']);
		expect(r.termino).toBe('2027-01-18');
	});

	test('sem nada a gerar, o término é a última aula mantida', () => {
		const r = planejar({ inicio: SEG, horarios: [], disciplinas: [{ disciplina: 1, carga: 60 }], mantidas: [{ data: '2027-02-01', hora: '08:00', tempo: 60, disciplina: 1 }] });
		expect(r.aulas).toEqual([]);
		expect(r.termino).toBe('2027-02-01');
	});

	test('sub-pacotes: cada fila só nos horários do seu sub-pacote', () => {
		const r = planejar({
			inicio: SEG,
			horarios: [{ dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '10:00', subpacote: 5 }, { dia: 'TERCA-FEIRA', inicio: '08:00', fim: '10:00', subpacote: 6 }],
			disciplinas: [{ disciplina: 1, subpacote: 5, prioridade: 1, carga: 120 }, { disciplina: 2, subpacote: 6, prioridade: 2, carga: 240 }],
		});
		expect(r.aulas.map((a) => [a.data, a.disciplina])).toEqual([['2026-12-21', 1], ['2026-12-22', 2], ['2026-12-29', 2]]);
		expect(r.termino).toBe('2026-12-29');
	});

	test('sub-pacote sem horário fica fora com aviso', () => {
		const r = planejar({
			inicio: SEG,
			horarios: [{ dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '10:00', subpacote: 5 }, { dia: 'TERCA-FEIRA', inicio: '08:00', fim: '10:00', subpacote: 6 }],
			disciplinas: [{ disciplina: 1, subpacote: 5, carga: 120 }, { disciplina: 3, subpacote: 9, carga: 120 }],
		});
		expect(r.aulas).toHaveLength(1);
		expect(r.avisos[0]).toMatch(/sub-pacote sem horário/);
	});

	test('sem horário ou sem caber em 2 anos responde 422', () => {
		expect(() => planejar({ inicio: SEG, disciplinas: [{ disciplina: 1, carga: 60 }] })).toThrow(ErroPrePauta);
		const tudoFeriado = () => planejar({
			inicio: SEG,
			horarios: [{ dia: 'SEGUNDA-FEIRA', inicio: '08:00', fim: '09:00' }],
			disciplinas: [{ disciplina: 1, carga: 60 }],
			feriados: [{ inicio: '2026-01-01', fim: '2030-12-31' }],
		});
		expect(tudoFeriado).toThrow(/não cabe/);
		try { tudoFeriado(); } catch (e) { expect(e.status).toBe(422); }
	});
});
