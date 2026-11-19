/*
 * Horários de trabalho do PPCP (tabelas horario + horariodomingo ... horariosabado do desktop): regras puras, sem banco,
 * usadas pela definição do cadastro (controllers/ppcp/cadastros/horarios.js) e pelos testes.
 *
 * Cada dia tem até 3 turnos (1º matutino, 2º vespertino, 3º noturno), cada um com entrada/saída e um intervalo
 * (início = ENTINTERVALOn, fim = SAIINTERVALOn). O desktop grava 00:00:00 para "sem turno".
 *   - Vazio nos dois lados (ou 00:00 e 00:00) = sem turno / sem intervalo.
 *   - Saída menor que a entrada = o turno termina no dia seguinte (ex.: 22:00 às 06:00 = 8 horas).
 *   - Validação: turno com só um lado, entrada igual à saída, intervalo com só um lado, fora do turno ou invertido,
 *     turnos sobrepostos no mesmo dia (e o noturno que avança sobre o 1º turno do dia seguinte).
 */

const DIAS = [
	{ chave: 'domingo', tabela: 'horariodomingo', coluna: 'CODIGODOM', nome: 'Domingo', curto: 'Dom' },
	{ chave: 'segunda', tabela: 'horariosegunda', coluna: 'CODIGOSEG', nome: 'Segunda-feira', curto: 'Seg' },
	{ chave: 'terca', tabela: 'horarioterca', coluna: 'CODIGOTER', nome: 'Terça-feira', curto: 'Ter' },
	{ chave: 'quarta', tabela: 'horarioquarta', coluna: 'CODIGOQUAR', nome: 'Quarta-feira', curto: 'Qua' },
	{ chave: 'quinta', tabela: 'horarioquinta', coluna: 'CODIGOQUI', nome: 'Quinta-feira', curto: 'Qui' },
	{ chave: 'sexta', tabela: 'horariosexta', coluna: 'CODIGOSEX', nome: 'Sexta-feira', curto: 'Sex' },
	{ chave: 'sabado', tabela: 'horariosabado', coluna: 'CODIGOSAB', nome: 'Sábado', curto: 'Sáb' },
];
const TURNOS = [1, 2, 3];
const NOMES_TURNO = { 1: '1º turno (matutino)', 2: '2º turno (vespertino)', 3: '3º turno (noturno)' };
const DIA = 1440;

/** 'HH:MM' ou 'HH:MM:SS' -> minutos; '' / null -> null; inválido -> NaN. */
function minutos(valor) {
	const t = valor === null || valor === undefined ? '' : String(valor).trim();
	if (!t) return null;
	const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(t);
	if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return NaN;
	return Number(m[1]) * 60 + Number(m[2]);
}

const hhmm = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
/** Duração em minutos -> '8h' / '7h30' (para mensagens e log). */
const duracao = (min) => `${Math.floor(min / 60)}h${min % 60 ? String(min % 60).padStart(2, '0') : ''}`;
/** Distância de a até b andando para frente no relógio (b menor que a = dia seguinte). */
const adiante = (a, b) => (b - a + DIA) % DIA;

/** Par início/fim já lido: vazio nos dois (ou 00:00 nos dois) = sem turno/intervalo; um só preenchido = umLado. */
function par(inicio, fim) {
	const a = minutos(inicio);
	const b = minutos(fim);
	const vazio = (a === null && b === null) || (a === 0 && b === 0);
	return { a, b, vazio, umLado: !vazio && (a === null || b === null) };
}

/**
 * Lê um turno { entrada, saida, intervalo_inicio, intervalo_fim } e devolve
 * { vazio, entrada, saida, duracao, intervalo: { inicio, fim, duracao } | null, minutos, problemas: [] }.
 */
function lerTurno(turno = {}, rotulo = 'Turno') {
	const problemas = [];
	const t = par(turno.entrada, turno.saida);
	const i = par(turno.intervalo_inicio, turno.intervalo_fim);
	const r = { vazio: t.vazio, entrada: null, saida: null, duracao: 0, intervalo: null, minutos: 0, problemas };

	for (const [campo, v] of [['entrada', t.a], ['saída', t.b], ['início do intervalo', i.a], ['fim do intervalo', i.b]]) {
		if (Number.isNaN(v)) problemas.push(`${rotulo}: ${campo} inválida (use HH:MM)`);
	}
	if (problemas.length) return r;

	if (t.vazio) {
		if (!i.vazio) problemas.push(`${rotulo}: há intervalo sem entrada e saída do turno`);
		return r;
	}
	if (t.umLado) {
		problemas.push(`${rotulo}: informe a entrada e a saída (ou deixe as duas vazias para não ter turno)`);
		return r;
	}
	if (t.a === t.b) {
		problemas.push(`${rotulo}: a entrada e a saída são iguais (${hhmm(t.a)})`);
		return r;
	}
	r.entrada = t.a;
	r.saida = t.b;
	r.duracao = adiante(t.a, t.b);

	if (!i.vazio) {
		if (i.umLado) problemas.push(`${rotulo}: informe o início e o fim do intervalo (ou deixe os dois vazios)`);
		else if (i.a === i.b) problemas.push(`${rotulo}: o início e o fim do intervalo são iguais (${hhmm(i.a)})`);
		else {
			// Posições contadas a partir da entrada (vale para o turno que passa da meia-noite)
			const pa = adiante(t.a, i.a);
			const pb = adiante(t.a, i.b);
			if (pa === 0 || pa >= r.duracao || pb === 0 || pb >= r.duracao) {
				problemas.push(`${rotulo}: o intervalo ${hhmm(i.a)} às ${hhmm(i.b)} fica fora do turno ${hhmm(t.a)} às ${hhmm(t.b)}`);
			} else if (pb < pa) {
				problemas.push(`${rotulo}: o intervalo está invertido (fim ${hhmm(i.b)} antes do início ${hhmm(i.a)})`);
			} else r.intervalo = { inicio: i.a, fim: i.b, duracao: pb - pa };
		}
	}
	r.minutos = r.duracao - (r.intervalo ? r.intervalo.duracao : 0);
	return r;
}

/**
 * Valida e calcula a semana. dias: { domingo: [turno1, turno2, turno3], segunda: [...], ... } (dia ausente = sem turnos).
 * Devolve { dias: { <dia>: { turnos: [lido x3], minutos } }, minutosSemana, diasTrabalhados, problemas: [] }.
 */
function lerSemana(dias = {}) {
	const problemas = [];
	const saida = {};
	for (const d of DIAS) {
		const lista = Array.isArray(dias && dias[d.chave]) ? dias[d.chave] : [];
		const turnos = TURNOS.map((n) => lerTurno(lista[n - 1] || {}, `${d.nome}, ${NOMES_TURNO[n]}`));
		turnos.forEach((t) => problemas.push(...t.problemas));
		// Sobreposição no mesmo dia: cada turno vai de entrada até entrada + duração (pode passar de 24h)
		const validos = turnos.map((t, i) => ({ ...t, n: i + 1 })).filter((t) => !t.vazio && t.duracao);
		for (let x = 0; x < validos.length; x += 1) {
			for (let y = x + 1; y < validos.length; y += 1) {
				const a = validos[x];
				const b = validos[y];
				if (a.entrada < b.entrada + b.duracao && b.entrada < a.entrada + a.duracao) {
					problemas.push(`${d.nome}: o ${a.n}º turno (${hhmm(a.entrada)} às ${hhmm(a.saida)}) e o ${b.n}º turno (${hhmm(b.entrada)} às ${hhmm(b.saida)}) se sobrepõem`);
				}
			}
		}
		saida[d.chave] = { turnos, minutos: turnos.reduce((s, t) => s + t.minutos, 0), validos };
	}
	// Turno que passa da meia-noite e avança sobre um turno do dia seguinte
	DIAS.forEach((d, i) => {
		const seguinte = DIAS[(i + 1) % DIAS.length];
		for (const a of saida[d.chave].validos) {
			const fim = a.entrada + a.duracao - DIA;
			if (fim <= 0) continue;
			for (const b of saida[seguinte.chave].validos) {
				if (b.entrada < fim) {
					problemas.push(`${d.nome}: o ${a.n}º turno (${hhmm(a.entrada)} às ${hhmm(a.saida)}) termina no dia seguinte e se sobrepõe ao ${b.n}º turno de ${seguinte.nome.toLowerCase()} (${hhmm(b.entrada)} às ${hhmm(b.saida)})`);
				}
			}
		}
	});
	for (const d of DIAS) delete saida[d.chave].validos;
	const minutosSemana = DIAS.reduce((s, d) => s + saida[d.chave].minutos, 0);
	const diasTrabalhados = DIAS.filter((d) => saida[d.chave].minutos > 0).length;
	return { dias: saida, minutosSemana, diasTrabalhados, problemas };
}

/** Colunas da tabela do dia (horario<dia>) para gravar um dia lido por lerSemana (sem turno = 00:00:00, como o desktop). */
function colunasDoDia(dia) {
	const tempo = (min) => (min === null || min === undefined ? '00:00:00' : `${hhmm(min)}:00`);
	const linha = {};
	dia.turnos.forEach((t, i) => {
		const n = i + 1;
		linha[`ENTRADA${n}`] = tempo(t.vazio ? null : t.entrada);
		linha[`SAIDA${n}`] = tempo(t.vazio ? null : t.saida);
		linha[`ENTINTERVALO${n}`] = tempo(t.intervalo ? t.intervalo.inicio : null);
		linha[`SAIINTERVALO${n}`] = tempo(t.intervalo ? t.intervalo.fim : null);
	});
	return linha;
}

/** Linha da tabela do dia (horario<dia>) -> [turno x3] para a tela ('' quando não há turno/intervalo). */
function turnosDaLinha(linha) {
	// NULL na tabela vale como 00:00 (o desktop grava 00:00:00 para "sem turno")
	const valor = (coluna) => (linha && linha[coluna] ? String(linha[coluna]).slice(0, 5) : '00:00');
	return TURNOS.map((n) => {
		const t = par(valor(`ENTRADA${n}`), valor(`SAIDA${n}`));
		const i = par(valor(`ENTINTERVALO${n}`), valor(`SAIINTERVALO${n}`));
		return {
			entrada: t.vazio ? '' : valor(`ENTRADA${n}`),
			saida: t.vazio ? '' : valor(`SAIDA${n}`),
			intervalo_inicio: i.vazio ? '' : valor(`ENTINTERVALO${n}`),
			intervalo_fim: i.vazio ? '' : valor(`SAIINTERVALO${n}`),
		};
	});
}

/** Texto de um turno para o log: '08:00 às 17:00 (intervalo 12:00 às 13:00)' ou '' sem turno. */
function textoTurno(t) {
	if (!t || !t.entrada || !t.saida) return '';
	return `${t.entrada} às ${t.saida}${t.intervalo_inicio && t.intervalo_fim ? ` (intervalo ${t.intervalo_inicio} às ${t.intervalo_fim})` : ''}`;
}

module.exports = { DIAS, TURNOS, NOMES_TURNO, minutos, hhmm, duracao, lerTurno, lerSemana, colunasDoDia, turnosDaLinha, textoTurno };
