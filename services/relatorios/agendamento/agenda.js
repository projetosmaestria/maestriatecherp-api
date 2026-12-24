/*
 * Datas do envio agendado de Meus relatórios, sem banco. Tudo no horário de Brasília, em texto 'AAAA-MM-DD HH:MM:SS'
 * (compara e grava sem depender do fuso do servidor ou do MySQL).
 */

const FREQUENCIAS = { DIARIA: 'Todos os dias', SEMANAL: 'Dias da semana', MENSAL: 'Uma vez por mês' };
const DIAS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

const agora = (d = new Date()) => d.toLocaleString('sv-SE', { timeZone: 'America/Sao_Paulo' });
const iso = (d) => d.toISOString().slice(0, 10);
const somarDias = (dia, n) => { const d = new Date(`${dia}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return iso(d); };
function somarMinutos(quando, n) {
	const d = new Date(`${quando.replace(' ', 'T')}Z`);
	d.setUTCMinutes(d.getUTCMinutes() + n);
	return d.toISOString().slice(0, 19).replace('T', ' ');
}

const diasDaSemana = (texto) => [...new Set(String(texto ?? '').split(',').filter((x) => /^[0-6]$/.test(x)).map(Number))].sort();

/** O agendamento envia neste dia? No mês mais curto que DIA_MES, vale o último dia. */
function enviaNoDia(a, dia) {
	if (a.frequencia === 'DIARIA') return true;
	const d = new Date(`${dia}T00:00:00Z`);
	if (a.frequencia === 'SEMANAL') return diasDaSemana(a.dias_semana).includes(d.getUTCDay());
	const ultimo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
	return d.getUTCDate() === Math.min(Number(a.dia_mes), ultimo);
}

/** Primeiro envio depois de `depoisDe`, ou null quando a frequência está incompleta. */
function proximo(a, depoisDe) {
	const hora = `${a.hora}:00`;
	let dia = depoisDe.slice(0, 10);
	for (let i = 0; i <= 62; i++, dia = somarDias(dia, 1)) {
		if (`${dia} ${hora}` > depoisDe && enviaNoDia(a, dia)) return `${dia} ${hora}`;
	}
	return null;
}

/** "Toda segunda e quinta, às 07:00". */
function descrever(a) {
	const as = `às ${a.hora}`;
	if (a.frequencia === 'DIARIA') return `Todos os dias, ${as}`;
	if (a.frequencia === 'MENSAL') return Number(a.dia_mes) >= 31 ? `Todo último dia do mês, ${as}` : `Todo dia ${Number(a.dia_mes)}, ${as}`;
	const dias = diasDaSemana(a.dias_semana);
	if (dias.join() === '1,2,3,4,5') return `De segunda a sexta, ${as}`;
	const nomes = dias.map((d) => DIAS[d]);
	return `Toda semana: ${nomes.length > 1 ? `${nomes.slice(0, -1).join(', ')} e ${nomes[nomes.length - 1]}` : nomes[0]}, ${as}`;
}

module.exports = { FREQUENCIAS, DIAS, agora, somarDias, somarMinutos, diasDaSemana, proximo, descrever };
