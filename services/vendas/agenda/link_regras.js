const { ErroBaixa } = require('../../financeiro/baixa/banco');

/*
 * Regras puras do link de agendamento da Agenda (pedidos de reunião por uma página pública): configuração do link,
 * horários livres, validação do pedido, convite (.ics) e os textos dos e-mails a quem pediu.
 *
 * Datas e horas são sempre do horário de Brasília, como o resto da agenda (inicio_compromisso), tratadas como
 * "AAAA-MM-DD HH:MM" sem fuso. As contas usam minutos desde 1970 calculados como se fosse UTC (o Brasil não tem
 * horário de verão), então nunca dependem do fuso do servidor.
 */

const FUSO = 'America/Sao_Paulo';
/** Diferença de Brasília para o UTC, em minutos (sem horário de verão desde 2019). */
const DESLOCAMENTO_UTC_MIN = 180;

const LIMITES = {
	titulo: 100, apresentacao: 2000, tipoTitulo: 100, tipoDescricao: 500, local: 100,
	nome: 150, email: 150, telefone: 30, empresa: 150, assunto: 100, mensagem: 2000, motivo: 500,
	tipos: 10, horarios: 42, antecedenciaMax: 7 * 24 * 60, janelaMax: 365, intervaloMax: 240, limiteDiaMax: 50,
	duracaoMin: 5, duracaoMax: 8 * 60, diasConsulta: 14,
};

const SITUACOES = { P: 'Pendente', A: 'Aceito', R: 'Recusado', C: 'Cancelado' };
const DIAS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

const texto = (v, max) => String(v === null || v === undefined ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max);
const sim = (v) => v === true || v === 'S' || v === 's' || v === 'true' || v === 1 || v === '1';
const p2 = (n) => String(n).padStart(2, '0');
const EMAIL_VALIDO = /^[^\s@;,<>"]+@[^\s@;,<>"]+\.[^\s@;,<>"]+$/;
const HORA = /^([01]\d|2[0-3]):([0-5]\d)(?::00)?$/;
const DATA = /^\d{4}-\d{2}-\d{2}$/;
const DATA_HORA = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})/;

/* ---------- Tempo (minutos "como UTC") ---------- */

/** "HH:MM" → minutos do dia, ou null. */
function minutosDaHora(v) {
	const m = HORA.exec(String(v || '').trim());
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Minutos do dia → "HH:MM". */
const horaDosMinutos = (m) => `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;

/** "AAAA-MM-DD" → minutos da meia-noite daquele dia, ou null. */
function minutosDaData(v) {
	const t = String(v || '').slice(0, 10);
	if (!DATA.test(t)) return null;
	const ms = Date.parse(`${t}T00:00:00Z`);
	return Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== t ? null : ms / 60000;
}

/** "AAAA-MM-DD HH:MM[:SS]" (ou com T) → minutos, ou null. */
function minutosDe(v) {
	const m = DATA_HORA.exec(String(v || ''));
	if (!m) return null;
	const dia = minutosDaData(m[1]);
	const hora = minutosDaHora(`${m[2]}:${m[3]}`);
	return dia === null || hora === null ? null : dia + hora;
}

/** Minutos → { data: "AAAA-MM-DD", hora: "HH:MM", completo: "AAAA-MM-DD HH:MM:00" }. */
function deMinutos(min) {
	const iso = new Date(min * 60000).toISOString();
	const data = iso.slice(0, 10);
	const hora = iso.slice(11, 16);
	return { data, hora, completo: `${data} ${hora}:00` };
}

/** Dia da semana (0 = domingo) de uma data em minutos. */
const diaDaSemana = (min) => new Date(min * 60000).getUTCDay();

/** Agora em Brasília, em minutos (pelo relógio do servidor, qualquer que seja o fuso dele). */
function agoraBrasilia(data = new Date()) {
	const partes = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
		timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
	}).formatToParts(data).map((p) => [p.type, p.value]));
	return minutosDe(`${partes.year}-${partes.month}-${partes.day} ${partes.hour}:${partes.minute}`);
}

/** "terça-feira, 15 de dezembro de 2026, das 10:00 às 10:30 (horário de Brasília)". */
function periodoPorExtenso(inicio, fim) {
	const i = minutosDe(inicio);
	const f = minutosDe(fim);
	if (i === null || f === null) return '';
	const d = new Date(i * 60000);
	return `${DIAS[d.getUTCDay()]}, ${d.getUTCDate()} de ${MESES[d.getUTCMonth()]} de ${d.getUTCFullYear()}, `
		+ `das ${deMinutos(i).hora} às ${deMinutos(f).hora} (horário de Brasília)`;
}

/* ---------- Configuração do link ---------- */

/** Inteiro dentro dos limites ou o erro na lista. */
function inteiro(v, { min, max, padrao, rotulo }, erros) {
	if (v === undefined || v === null || v === '') return padrao;
	const n = Number(v);
	if (!Number.isInteger(n) || n < min || n > max) {
		erros.push(`${rotulo}: informe um número inteiro de ${min} a ${max}.`);
		return padrao;
	}
	return n;
}

/**
 * Valida a configuração enviada pela tela. Erros juntos num 422. Link ativo exige ao menos um tipo de reunião ativo e
 * um horário livre; os horários de um mesmo dia não podem se sobrepor.
 */
function normalizarConfiguracao(body = {}) {
	const erros = [];
	const ativo = sim(body.ativo);
	const titulo = texto(body.titulo, LIMITES.titulo);
	const apresentacao = texto(body.apresentacao, LIMITES.apresentacao);
	const antecedencia = inteiro(body.antecedencia_min, { min: 0, max: LIMITES.antecedenciaMax, padrao: 240, rotulo: 'Antecedência mínima (minutos)' }, erros);
	const janela = inteiro(body.dias_janela, { min: 1, max: LIMITES.janelaMax, padrao: 30, rotulo: 'Dias à frente' }, erros);
	const intervalo = inteiro(body.intervalo_min, { min: 0, max: LIMITES.intervaloMax, padrao: 0, rotulo: 'Intervalo entre reuniões (minutos)' }, erros);
	const limiteDia = inteiro(body.limite_dia, { min: 0, max: LIMITES.limiteDiaMax, padrao: 0, rotulo: 'Limite de reuniões por dia' }, erros);

	const horariosBrutos = Array.isArray(body.horarios) ? body.horarios : [];
	if (horariosBrutos.length > LIMITES.horarios) erros.push(`Informe até ${LIMITES.horarios} faixas de horário.`);
	const horarios = [];
	horariosBrutos.slice(0, LIMITES.horarios).forEach((h, i) => {
		const dia = Number(h && h.dia);
		const ini = minutosDaHora(h && h.inicio);
		const fim = minutosDaHora(h && h.fim);
		if (!Number.isInteger(dia) || dia < 0 || dia > 6 || ini === null || fim === null) {
			erros.push(`Horário ${i + 1}: informe o dia da semana, o início e o fim (HH:MM).`);
			return;
		}
		if (fim <= ini) { erros.push(`Horário de ${DIAS[dia]}: o fim (${horaDosMinutos(fim)}) deve ser depois do início (${horaDosMinutos(ini)}).`); return; }
		horarios.push({ dia, inicio: ini, fim });
	});
	horarios.sort((a, b) => a.dia - b.dia || a.inicio - b.inicio);
	for (let i = 1; i < horarios.length; i++) {
		const a = horarios[i - 1];
		const b = horarios[i];
		if (a.dia === b.dia && b.inicio < a.fim) {
			erros.push(`Os horários de ${DIAS[a.dia]} se sobrepõem (${horaDosMinutos(a.inicio)}–${horaDosMinutos(a.fim)} e ${horaDosMinutos(b.inicio)}–${horaDosMinutos(b.fim)}).`);
		}
	}

	const tiposBrutos = Array.isArray(body.tipos) ? body.tipos : [];
	if (tiposBrutos.length > LIMITES.tipos) erros.push(`Informe até ${LIMITES.tipos} tipos de reunião.`);
	const tipos = [];
	tiposBrutos.slice(0, LIMITES.tipos).forEach((t, i) => {
		const tituloTipo = texto(t && t.titulo, LIMITES.tipoTitulo);
		const duracao = Number(t && t.duracao);
		if (!tituloTipo) erros.push(`Tipo de reunião ${i + 1}: informe o título.`);
		if (!Number.isInteger(duracao) || duracao < LIMITES.duracaoMin || duracao > LIMITES.duracaoMax || duracao % 5 !== 0) {
			erros.push(`Tipo de reunião ${tituloTipo || i + 1}: a duração vai de ${LIMITES.duracaoMin} a ${LIMITES.duracaoMax} minutos, de 5 em 5.`);
		}
		tipos.push({
			id: Number(t && t.id) || 0, titulo: tituloTipo, descricao: texto(t && t.descricao, LIMITES.tipoDescricao),
			duracao: Number.isInteger(duracao) ? duracao : 30, local: texto(t && t.local, LIMITES.local),
			confirmarAutomatico: sim(t && t.confirmar_automatico), ativo: t && t.ativo !== undefined ? sim(t.ativo) : true, ordem: i,
		});
	});

	if (ativo && !tipos.some((t) => t.ativo)) erros.push('Para deixar o link ativo, cadastre ao menos um tipo de reunião ativo.');
	if (ativo && !horarios.length) erros.push('Para deixar o link ativo, informe ao menos um horário livre.');
	if (erros.length) throw new ErroBaixa(422, erros.join(' '));
	return { ativo, titulo, apresentacao, antecedencia, janela, intervalo, limiteDia, horarios, tipos };
}

/** Configuração sugerida para quem ainda não tem link: segunda a sexta, 9h–12h e 14h–18h, reunião de 30 minutos. */
function configuracaoInicial(nome) {
	const horarios = [];
	for (let dia = 1; dia <= 5; dia++) {
		horarios.push({ dia, inicio: '09:00', fim: '12:00' }, { dia, inicio: '14:00', fim: '18:00' });
	}
	return {
		ativo: false, titulo: nome ? `Agende uma conversa com ${nome}` : 'Agende uma conversa', apresentacao: '',
		antecedencia_min: 240, dias_janela: 30, intervalo_min: 0, limite_dia: 0, horarios,
		tipos: [{ id: 0, titulo: 'Reunião', descricao: '', duracao: 30, local: 'Online', confirmar_automatico: false, ativo: true }],
	};
}

/* ---------- Horários livres ---------- */

/** Passo entre os horários oferecidos: de 30 em 30 minutos, ou de 15 em 15 quando a duração não é múltipla de 30. */
const passo = (duracao) => (duracao % 30 === 0 ? 30 : 15);

/**
 * Horários livres por dia, para a página pública.
 *   link      { antecedencia, janela, intervalo, limiteDia }
 *   horarios  [{ dia, inicio, fim }] em minutos do dia
 *   duracao   minutos da reunião
 *   ocupados  [{ inicio, fim }] "AAAA-MM-DD HH:MM:SS" (compromissos do colaborador e pedidos pendentes)
 *   porDia    { "AAAA-MM-DD": n } reuniões pelo link já marcadas ou pendentes no dia (para o limite)
 *   agora     minutos (agoraBrasilia())
 *   inicio    "AAAA-MM-DD" do primeiro dia pedido; dias: quantos dias
 * Devolve [{ data, horarios: ["HH:MM", ...] }] só com os dias dentro da janela (o de hoje inclusive).
 */
function horariosLivres({ link, horarios, duracao, ocupados = [], porDia = {}, agora, inicio, dias = 7 }) {
	const hoje = Math.floor(agora / 1440) * 1440;
	const ultimo = hoje + link.janela * 1440;
	const primeiro = Math.max(minutosDaData(inicio) ?? hoje, hoje);
	const menorInicio = agora + link.antecedencia;
	const bloqueios = ocupados
		.map((o) => ({ i: minutosDe(o.inicio), f: minutosDe(o.fim) }))
		.filter((o) => o.i !== null)
		.map((o) => ({ i: o.i - link.intervalo, f: Math.max(o.f ?? o.i, o.i) + link.intervalo }));
	const resultado = [];
	for (let n = 0; n < Math.min(Math.max(Number(dias) || 7, 1), LIMITES.diasConsulta); n++) {
		const dia = primeiro + n * 1440;
		if (dia > ultimo) break;
		const data = deMinutos(dia).data;
		const livres = [];
		const lotado = link.limiteDia > 0 && (Number(porDia[data]) || 0) >= link.limiteDia;
		if (!lotado) {
			for (const h of horarios.filter((x) => x.dia === diaDaSemana(dia))) {
				for (let s = h.inicio; s + duracao <= h.fim; s += passo(duracao)) {
					const ini = dia + s;
					const fim = ini + duracao;
					if (ini < menorInicio) continue;
					if (bloqueios.some((b) => ini < b.f && fim > b.i)) continue;
					livres.push(horaDosMinutos(s));
				}
			}
		}
		resultado.push({ data, horarios: [...new Set(livres)].sort() });
	}
	return resultado;
}

/* ---------- Pedido ---------- */

/** Valida o pedido feito na página pública. Erros juntos num 422. */
function normalizarPedido(body = {}) {
	const erros = [];
	const nome = texto(body.nome, LIMITES.nome);
	const email = texto(body.email, LIMITES.email).toLowerCase();
	const telefone = texto(body.telefone, LIMITES.telefone);
	const empresa = texto(body.empresa, LIMITES.empresa);
	const assunto = texto(body.assunto, LIMITES.assunto);
	const mensagem = texto(body.mensagem, LIMITES.mensagem);
	const tipo = Number(body.tipo) || 0;
	const inicio = minutosDe(body.inicio);
	if (!nome) erros.push('Informe o seu nome.');
	if (!email) erros.push('Informe o seu e-mail.');
	else if (!EMAIL_VALIDO.test(email)) erros.push('O e-mail informado não parece válido.');
	if (telefone && !/^[0-9()+\-\s.]{8,30}$/.test(telefone)) erros.push('O telefone informado não parece válido.');
	if (!tipo) erros.push('Escolha o tipo de reunião.');
	if (inicio === null) erros.push('Escolha o dia e o horário.');
	if (erros.length) throw new ErroBaixa(422, erros.join(' '));
	return { nome, email, telefone, empresa, assunto, mensagem, tipo, inicio };
}

/** O horário pedido continua livre? (o mesmo cálculo da página, para o dia do pedido) */
function horarioDisponivel(pedidoInicio, parametros) {
	const { data, hora } = deMinutos(pedidoInicio);
	const [dia] = horariosLivres({ ...parametros, inicio: data, dias: 1 });
	return Boolean(dia && dia.data === data && dia.horarios.includes(hora));
}

/** Texto do compromisso criado ao aceitar (descrição da agenda). */
function descricaoCompromisso(s) {
	return [
		`Pedido de reunião pelo link de agendamento (código ${s.id}).`,
		'',
		`Nome: ${s.nome}`,
		`E-mail: ${s.email}`,
		s.telefone ? `Telefone: ${s.telefone}` : '',
		s.empresa ? `Empresa: ${s.empresa}` : '',
		s.assunto ? `Assunto: ${s.assunto}` : '',
		s.mensagem ? `\nMensagem:\n${s.mensagem}` : '',
	].filter((l) => l !== '').join('\n');
}

/** Assunto do compromisso: o assunto do pedido ou o tipo de reunião, com o nome de quem pediu. */
function assuntoCompromisso(s) {
	return `${s.assunto || s.tipo_titulo || 'Reunião'} - ${s.nome}`.slice(0, 100);
}

/* ---------- Convite (.ics) ---------- */

const icsTexto = (v) => String(v || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Minutos de Brasília → "AAAAMMDDTHHMMSSZ" (UTC). */
const icsData = (min) => new Date((min + DESLOCAMENTO_UTC_MIN) * 60000).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
/** Linhas do .ics com no máximo 75 caracteres (dobradas com espaço). */
function dobrar(linha) {
	const partes = [];
	let resto = linha;
	while (resto.length > 75) { partes.push(resto.slice(0, 75)); resto = ` ${resto.slice(75)}`; }
	partes.push(resto);
	return partes.join('\r\n');
}

/**
 * Convite no formato iCalendar (RFC 5545). metodo REQUEST (marcada) ou CANCEL (cancelada); o uid e a sequência
 * fazem o calendário de quem recebe atualizar o mesmo evento.
 */
function convite({ uid, inicio, fim, titulo, descricao, local, organizador, convidado, metodo = 'REQUEST', sequencia = 0, agora = new Date() }) {
	const carimbo = agora.toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
	const linhas = [
		'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//MaestriaTech//MaestriaTech Agenda//PT', 'CALSCALE:GREGORIAN', `METHOD:${metodo}`,
		'BEGIN:VEVENT',
		`UID:${uid}`, `DTSTAMP:${carimbo}`, `SEQUENCE:${sequencia}`,
		`DTSTART:${icsData(minutosDe(inicio))}`, `DTEND:${icsData(minutosDe(fim))}`,
		`SUMMARY:${icsTexto(titulo)}`,
		descricao ? `DESCRIPTION:${icsTexto(descricao)}` : '',
		local ? `LOCATION:${icsTexto(local)}` : '',
		organizador && organizador.email ? `ORGANIZER;CN=${icsTexto(organizador.nome)}:mailto:${organizador.email}` : '',
		convidado && convidado.email ? `ATTENDEE;CN=${icsTexto(convidado.nome)};ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:${convidado.email}` : '',
		`STATUS:${metodo === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
		'END:VEVENT', 'END:VCALENDAR',
	].filter(Boolean);
	return `${linhas.map(dobrar).join('\r\n')}\r\n`;
}

/* ---------- E-mails a quem pediu ---------- */

const html = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * E-mail a quem pediu a reunião. evento: recebido (pendente), confirmado, recusado ou cancelado (pelo colaborador ou
 * pela própria pessoa). Devolve { assunto, html }.
 */
function email(evento, { s, colaborador, empresa, linkCancelar = '', meet = '' }) {
	const quando = periodoPorExtenso(s.inicio, s.fim);
	const com = [colaborador, empresa].filter(Boolean).join(' - ');
	const cabecalho = `<p>Olá, ${html(s.nome)}.</p>`;
	const detalhes = `<p><b>${html(s.tipo_titulo || 'Reunião')}</b> com ${html(com)}<br>${html(quando)}${s.local ? `<br>Local: ${html(s.local)}` : ''}`
		+ `${meet ? `<br>Videochamada: <a href="${html(meet)}">${html(meet)}</a>` : ''}</p>`;
	const cancelar = linkCancelar ? `<p>Se não puder comparecer, <a href="${html(linkCancelar)}">cancele por este link</a>.</p>` : '';
	const rodape = '<p style="color:#6b7280;font-size:12px">Mensagem automática enviada pelo MaestriaTech. Não é preciso responder.</p>';
	const modelos = {
		recebido: [`Recebemos o seu pedido de reunião com ${colaborador}`,
			`${cabecalho}<p>Recebemos o seu pedido de reunião. Assim que ${html(colaborador)} confirmar, você recebe outro e-mail com o convite.</p>${detalhes}${cancelar}`],
		confirmado: [`Reunião confirmada com ${colaborador}`,
			`${cabecalho}<p>A sua reunião está confirmada. O convite vai anexo para você incluir na sua agenda.</p>${detalhes}${cancelar}`],
		recusado: [`Não foi possível confirmar a reunião com ${colaborador}`,
			`${cabecalho}<p>Infelizmente não foi possível confirmar a reunião no horário pedido.</p>${detalhes}${s.motivo ? `<p>Motivo: ${html(s.motivo)}</p>` : ''}<p>Se quiser, escolha outro horário pelo mesmo link.</p>`],
		cancelado: [`Reunião cancelada com ${colaborador}`,
			`${cabecalho}<p>A reunião abaixo foi cancelada.</p>${detalhes}${s.motivo ? `<p>Motivo: ${html(s.motivo)}</p>` : ''}`],
	};
	const [assunto, corpo] = modelos[evento];
	return { assunto, html: `${corpo}${rodape}` };
}

module.exports = {
	FUSO, LIMITES, SITUACOES, DIAS, minutosDaHora, horaDosMinutos, minutosDaData, minutosDe, deMinutos, diaDaSemana, agoraBrasilia,
	periodoPorExtenso, normalizarConfiguracao, configuracaoInicial, passo, horariosLivres, normalizarPedido, horarioDisponivel,
	descricaoCompromisso, assuntoCompromisso, convite, email, EMAIL_VALIDO,
};
