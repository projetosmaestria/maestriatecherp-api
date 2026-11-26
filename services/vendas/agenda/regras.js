const { ErroBaixa } = require('../../financeiro/baixa/banco');
const { RELATIVOS, OPCAO_LEMBRETE, COR_PADRAO, TAMANHOS, DIAS_MAXIMOS } = require('./tabelas');

/*
 * Regras puras da Agenda: período do calendário, colaboradores que o usuário pode ver, validação do compromisso,
 * cores (TColor do Delphi) e a diferença de envolvidos.
 */

const texto = (v) => String(v === null || v === undefined ? '' : v).trim();
const ISO_DATA = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATA_HORA = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/;

/** Lista de códigos positivos ("3,5" ou [3, 5]), sem repetidos. */
function codigos(v) {
	const lista = Array.isArray(v) ? v : texto(v).split(',');
	return [...new Set(lista.map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0))];
}

/**
 * Período pedido pelo calendário (inicio inclusivo, fim exclusivo, como o FullCalendar envia). Datas inválidas ou
 * período maior que DIAS_MAXIMOS: 422.
 */
function periodo(q = {}) {
	const inicio = texto(q.inicio).slice(0, 10);
	const fim = texto(q.fim).slice(0, 10);
	if (!ISO_DATA.test(inicio) || !ISO_DATA.test(fim) || Number.isNaN(Date.parse(inicio)) || Number.isNaN(Date.parse(fim))) {
		throw new ErroBaixa(422, 'Informe o período do calendário (início e fim).');
	}
	const dias = (Date.parse(fim) - Date.parse(inicio)) / 86400000;
	if (dias <= 0) throw new ErroBaixa(422, 'O fim do período deve ser depois do início.');
	if (dias > DIAS_MAXIMOS) throw new ErroBaixa(422, `Escolha um período de até ${DIAS_MAXIMOS} dias.`);
	return { inicio: `${inicio} 00:00:00`, fim: `${fim} 00:00:00` };
}

/**
 * Colaboradores cuja agenda o usuário vê. Sem a 578.05 só a própria (o desktop desabilitava a escolha); com ela, os
 * pedidos (ou a própria, se nada foi pedido).
 */
function colaboradoresVisiveis(pedidos, usuario, podeOutros) {
	const proprio = Number(usuario) || 0;
	if (!podeOutros) return proprio ? [proprio] : [];
	const lista = codigos(pedidos);
	return lista.length ? lista : (proprio ? [proprio] : []);
}

/** TColor do Delphi (inteiro $00BBGGRR) para "#rrggbb". 0/vazio: branco, como o desktop grava quando não há cor. */
function corParaHex(valor) {
	const n = Number(valor);
	if (!Number.isFinite(n) || n <= 0) return COR_PADRAO;
	const c = n & 0xffffff;
	const hex = (x) => x.toString(16).padStart(2, '0');
	return `#${hex(c & 0xff)}${hex((c >> 8) & 0xff)}${hex((c >> 16) & 0xff)}`;
}

/** "#rrggbb" para o TColor do Delphi (o que o desktop lê em cor_label). Cor inválida: branco. */
function hexParaCor(valor) {
	const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(texto(valor));
	if (!m) return 0xffffff;
	const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16));
	return (b << 16) | (g << 8) | r;
}

/** Texto escuro ou claro conforme o fundo, para o compromisso ficar legível no calendário. */
function corDoTexto(hex) {
	const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
	if (!m) return '#1f2937';
	const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16));
	return (0.299 * r + 0.587 * g + 0.114 * b) > 150 ? '#1f2937' : '#ffffff';
}

/** "AAAA-MM-DDTHH:MM" → { data, hora, completo } ou null. */
function dataHora(v) {
	const m = ISO_DATA_HORA.exec(texto(v));
	if (!m || Number.isNaN(Date.parse(`${m[1]}T00:00:00Z`))) return null;
	const [h, mi] = [Number(m[2]), Number(m[3])];
	if (h > 23 || mi > 59) return null;
	const hora = `${m[2]}:${m[3]}:00`;
	return { data: m[1], hora, completo: `${m[1]} ${hora}` };
}

/** Minutos de antecedência do lembrete → "HH:MM:00" (agenda.tempo_antes_lembrete é TIME). */
function tempoLembrete(minutos) {
	const m = Math.max(0, Math.min(23 * 60 + 59, Math.round(Number(minutos) || 0)));
	return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`;
}

/** "HH:MM:SS" → minutos. */
function minutosDoTempo(v) {
	const m = /^(\d{1,3}):(\d{2})/.exec(texto(v));
	return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
}

/** Data e hora do lembrete: o início menos a antecedência (GravarRegistroChamada do desktop). */
function dataLembrete(inicio, minutos) {
	const d = new Date(`${inicio.data}T${inicio.hora}Z`);
	d.setUTCMinutes(d.getUTCMinutes() - (Math.round(Number(minutos) || 0)));
	return d.toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Valida e normaliza o compromisso enviado pela tela. Erros juntos num 422. O desktop só exigia o assunto e o
 * responsável; aqui o término também não pode ser antes do início (o desktop gravava assim e o calendário não mostrava).
 */
function normalizarCompromisso(body = {}) {
	const erros = [];
	const assunto = texto(body.assunto);
	if (!assunto) erros.push('Informe o assunto.');
	else if (assunto.length > TAMANHOS.assunto) erros.push(`O assunto pode ter até ${TAMANHOS.assunto} caracteres.`);
	const local = texto(body.local);
	if (local.length > TAMANHOS.local) erros.push(`O local pode ter até ${TAMANHOS.local} caracteres.`);
	const descricao = texto(body.descricao).slice(0, TAMANHOS.descricao);

	const responsavel = Number(body.responsavel) || 0;
	if (!responsavel) erros.push('Informe o responsável.');

	const inicio = dataHora(body.inicio);
	const fim = dataHora(body.fim);
	if (!inicio) erros.push('Informe a data e a hora de início.');
	if (!fim) erros.push('Informe a data e a hora de término.');
	if (inicio && fim && fim.completo < inicio.completo) erros.push('O término não pode ser antes do início.');

	let relativo = texto(body.relativo).toUpperCase();
	let relativoId = Number(body.relativo_id) || 0;
	if (relativo && !RELATIVOS[relativo]) erros.push('Escolha a que o compromisso é relativo: campanha, oportunidade ou produto.');
	if (!relativo) relativoId = 0;
	if (relativo && !relativoId) relativo = '';

	const lembrete = body.lembrete === true || body.lembrete === 'S' || body.lembrete === 'true' || body.lembrete === 1;
	const minutosLembrete = lembrete ? Math.round(Number(body.minutos_lembrete) || 0) : 0;
	if (lembrete && (minutosLembrete < 0 || minutosLembrete > 23 * 60 + 59)) erros.push('A antecedência do lembrete vai de 0 a 1439 minutos.');

	const envolvidos = codigos(body.envolvidos).filter((c) => c !== responsavel);
	if (erros.length) throw new ErroBaixa(422, erros.join(' '));

	return {
		assunto, local, descricao, responsavel, inicio, fim, relativo, relativoId,
		lead: Number(body.lead) || 0,
		cor: hexParaCor(body.cor || COR_PADRAO),
		lembrete, minutosLembrete,
		textoLembrete: lembrete ? texto(body.texto_lembrete).slice(0, TAMANHOS.lembrete) : '',
		envolvidos,
	};
}

/** Código do compromisso principal do grupo (o "pai": LIG_ID_AGENDA, ou o próprio quando não há ligação). */
function idDoGrupo(linha) {
	const pai = Number(linha.lig_id_agenda) || 0;
	return pai > 0 ? pai : Number(linha.id) || 0;
}

/** Envolvidos a incluir e a remover (por colaborador), comparando os atuais com os pedidos. Pura. */
function diferencaEnvolvidos(atuais, pedidos) {
	const a = new Set(atuais.map(Number));
	const p = new Set(pedidos.map(Number));
	return { incluir: [...p].filter((c) => !a.has(c)), remover: [...a].filter((c) => !p.has(c)), manter: [...p].filter((c) => a.has(c)) };
}

/** O usuário participa do grupo (responsável ou envolvido)? Sem a 578.05 só esses compromissos são abertos. */
function participa(grupo, usuario) {
	const u = Number(usuario) || 0;
	return grupo.responsavel === u || grupo.envolvidos.some((e) => e.codigo === u);
}

module.exports = {
	codigos, periodo, colaboradoresVisiveis, corParaHex, hexParaCor, corDoTexto, dataHora, tempoLembrete, minutosDoTempo,
	dataLembrete, normalizarCompromisso, idDoGrupo, diferencaEnvolvidos, participa, OPCAO_LEMBRETE,
};
