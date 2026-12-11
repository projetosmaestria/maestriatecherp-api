const crypto = require('crypto');

/*
 * Agenda > Google Agenda: regras sem banco nem rede (testadas em test/vendas/agenda_google.test.js).
 *
 * - corpoEvento(): o compromisso do SAX como evento do Google, marcado em extendedProperties.private.saxweb para
 *   nunca voltar para o SAX como "ocupado" (o SAX prevalece: o evento criado pelo SAX é sobrescrito pela próxima
 *   sincronização se for mudado no Google).
 * - assinatura(): resumo do que vai ao Google; só regrava o evento quando muda.
 * - ocupados(): os eventos do Google que ocupam a agenda (sem os criados pelo SAX, cancelados e os "disponível").
 * Horários do SAX são de Brasília (sem fuso no banco); o Brasil não tem horário de verão desde 2019 (-03:00).
 */

const FUSO = 'America/Sao_Paulo';
const DESLOCAMENTO = '-03:00';
const MARCA = 'saxweb';

/** "AAAA-MM-DD HH:MM:SS" (Brasília) → "AAAA-MM-DDTHH:MM:SS" para o Google com timeZone. */
const paraGoogle = (sql) => String(sql).slice(0, 19).replace(' ', 'T');
/** "AAAA-MM-DD HH:MM:SS" ou "AAAA-MM-DD" (Brasília) → RFC 3339 com o fuso (timeMin/timeMax). */
const rfc3339 = (sql) => `${String(sql).length <= 10 ? `${sql}T00:00:00` : paraGoogle(sql)}${DESLOCAMENTO}`;

const FORMATO = new Intl.DateTimeFormat('sv-SE', { timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
/** Instante (ISO com fuso) → "AAAA-MM-DD HH:MM:SS" de Brasília. */
const brasilia = (iso) => FORMATO.format(new Date(iso)).replace('T', ' ');

const somarMinutos = (sql, min) => brasilia(new Date(new Date(`${paraGoogle(sql)}${DESLOCAMENTO}`).getTime() + min * 60000).toISOString());

/** Local que pede videochamada: vazio ou com "online", "meet", "vídeo", "virtual". */
const pedeMeet = (local) => !String(local || '').trim() || /online|meet|v[ií]deo|virtual|remot/i.test(String(local));

/**
 * Compromisso do SAX → evento do Google.
 *   c { id, assunto, local, descricao, inicio, fim ("AAAA-MM-DD HH:MM:SS"), lembrete (minutos ou null) }
 */
function corpoEvento(c, { meet = false } = {}) {
	// término antes do início (o desktop grava assim às vezes): 30 minutos depois do início, como a tela mostra
	const fim = !c.fim || c.fim <= c.inicio ? somarMinutos(c.inicio, 30) : c.fim;
	const descricao = [String(c.descricao || '').trim(), 'Compromisso da agenda do MaestriaTech: altere por lá (o que for mudado aqui volta ao que está no MaestriaTech).']
		.filter(Boolean).join('\n\n');
	const corpo = {
		summary: String(c.assunto || 'Compromisso').slice(0, 300),
		location: String(c.local || '').slice(0, 300),
		description: descricao.slice(0, 4000),
		start: { dateTime: paraGoogle(c.inicio), timeZone: FUSO },
		end: { dateTime: paraGoogle(fim), timeZone: FUSO },
		reminders: c.lembrete === null || c.lembrete === undefined ? { useDefault: true } : { useDefault: false, overrides: [{ method: 'popup', minutes: Math.min(Math.max(Number(c.lembrete) || 0, 0), 40320) }] },
		extendedProperties: { private: { [MARCA]: '1', agenda: String(c.id) } },
		guestsCanModify: false,
	};
	if (meet) corpo.conferenceData = { createRequest: { requestId: `saxweb-${c.id}-${Date.now()}`, conferenceSolutionKey: { type: 'hangoutsMeet' } } };
	return corpo;
}

/** Resumo do que importa no evento (sem a videochamada, que só é pedida uma vez). */
function assinatura(corpo) {
	const { conferenceData, ...resto } = corpo;
	return crypto.createHash('sha256').update(JSON.stringify(resto)).digest('hex');
}

/** Link da videochamada do evento do Google (Meet), se houver. */
function linkMeet(evento) {
	if (!evento) return '';
	if (evento.hangoutLink) return String(evento.hangoutLink);
	const ponto = ((evento.conferenceData && evento.conferenceData.entryPoints) || []).find((p) => p.entryPointType === 'video');
	return ponto ? String(ponto.uri || '') : '';
}

/** Evento criado pelo SAX (não volta como ocupado). */
const doSax = (e) => Boolean(e && e.extendedProperties && e.extendedProperties.private && e.extendedProperties.private[MARCA]);

/**
 * Eventos do Google → ocupações da agenda [{ id, titulo, inicio, fim, dia_inteiro }] em Brasília.
 * Fora: criados pelo SAX, cancelados, marcados como "disponível" (transparent; o padrão dos eventos de dia inteiro)
 * e os que o colaborador recusou.
 */
function ocupados(itens) {
	const lista = [];
	for (const e of itens || []) {
		if (!e || e.status === 'cancelled' || e.transparency === 'transparent' || doSax(e)) continue;
		const eu = (e.attendees || []).find((a) => a.self);
		if (eu && eu.responseStatus === 'declined') continue;
		const s = e.start || {};
		const f = e.end || {};
		let inicio;
		let fim;
		if (s.dateTime) {
			inicio = brasilia(s.dateTime);
			fim = f.dateTime ? brasilia(f.dateTime) : somarMinutos(inicio, 30);
		} else if (s.date) {
			inicio = `${s.date} 00:00:00`;
			fim = `${f.date || s.date} 00:00:00`;
			if (fim <= inicio) fim = somarMinutos(inicio, 1440);
		} else continue;
		lista.push({ id: String(e.id || ''), titulo: String(e.summary || '').slice(0, 200), inicio, fim, dia_inteiro: !s.dateTime });
	}
	return lista;
}

module.exports = { FUSO, MARCA, paraGoogle, rfc3339, brasilia, somarMinutos, pedeMeet, corpoEvento, assinatura, linkMeet, doSax, ocupados };
