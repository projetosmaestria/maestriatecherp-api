const crypto = require('crypto');
const nodemailer = require('nodemailer');
const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const bancoEmpresa = require('../../../utils/banco_empresa');
const notificacao = require('../../../utils/notificacao');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const R = require('./link_regras');

/*
 * Link de agendamento da Agenda: cada colaborador (578.06) configura um link público com os tipos de reunião e os
 * horários livres; quem recebe o link escolhe um horário livre e pede a reunião (agenda_solicitacao). O pedido fica
 * pendente segurando o horário até o colaborador aceitar (vira compromisso na agenda dele) ou recusar; o tipo de
 * reunião pode confirmar sozinho. Quem pediu recebe e-mail a cada passo (com o convite .ics na confirmação) e pode
 * cancelar pelo link do e-mail. Decisões: docs/agenda/README.md.
 *
 * Tabelas (scripts_banco/script_agenda_link.sql): agenda_link, agenda_link_tipo, agenda_link_horario e
 * agenda_solicitacao, todas no principal. Sem o script aplicado, as rotas respondem 503 (logado) ou 404 (página).
 */

const TOKEN_FORMATO = /^[A-Za-z0-9_-]{43}$/;
const gerarToken = () => crypto.randomBytes(32).toString('base64url');
const COR_COMPROMISSO = '#cfe2ff';
const AGORA_SQL = () => R.deMinutos(R.agoraBrasilia()).completo;

/* ---------- Estrutura ---------- */

const cacheTabelas = bancoEmpresa.porEmpresa(() => ({}));
/** As tabelas do link existem nesta base? (guardado por empresa depois da primeira resposta positiva) */
async function disponivel() {
	const cache = cacheTabelas();
	if (cache.ok) return true;
	const [r] = await b.consultar(`SELECT COUNT(*) n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :pri
		AND TABLE_NAME IN ('agenda_link', 'agenda_link_tipo', 'agenda_link_horario', 'agenda_solicitacao')`, { pri: String(b.PRI()).replace(/`/g, '') });
	cache.ok = Number(r.n) === 4;
	return cache.ok;
}

async function exigirEstrutura() {
	if (!(await disponivel())) {
		throw new ErroBaixa(503, 'O link de agendamento ainda não está liberado nesta base (falta aplicar a atualização do banco de dados). Fale com o suporte.');
	}
}

/* ---------- Link ---------- */

/** Link com os tipos e os horários (null se não existe). */
async function carregar(onde, params, tr = null, travar = false) {
	const [l] = await b.consultar(`SELECT ID id, COLABORADOR_ID colaborador, TOKEN token, ATIVO ativo, TITULO titulo, APRESENTACAO apresentacao,
			ANTECEDENCIA_MIN antecedencia, DIAS_JANELA janela, INTERVALO_MIN intervalo, LIMITE_DIA limite_dia,
			DATE_FORMAT(DATA_CADASTRO, '%Y-%m-%d %H:%i') cadastro, DATE_FORMAT(DATA_ALTERACAO, '%Y-%m-%d %H:%i') alteracao
		FROM ${b.PRI()}.agenda_link WHERE ${onde} ${travar ? 'FOR UPDATE' : ''}`, params, tr);
	if (!l) return null;
	const tipos = await b.consultar(`SELECT ID id, TITULO titulo, DESCRICAO descricao, DURACAO_MIN duracao, LOCAL local,
			CONFIRMAR_AUTOMATICO confirmar, ATIVO ativo FROM ${b.PRI()}.agenda_link_tipo WHERE LINK_ID = :id ORDER BY ORDEM, ID`, { id: l.id }, tr);
	const horarios = await b.consultar(`SELECT DIA_SEMANA dia, TIME_FORMAT(HORA_INICIO, '%H:%i') inicio, TIME_FORMAT(HORA_FIM, '%H:%i') fim
		FROM ${b.PRI()}.agenda_link_horario WHERE LINK_ID = :id ORDER BY DIA_SEMANA, HORA_INICIO`, { id: l.id }, tr);
	return {
		id: Number(l.id), colaborador: Number(l.colaborador), token: l.token, ativo: l.ativo === 'S', titulo: l.titulo || '',
		apresentacao: l.apresentacao || '', antecedencia: Number(l.antecedencia) || 0, janela: Number(l.janela) || 1,
		intervalo: Number(l.intervalo) || 0, limiteDia: Number(l.limite_dia) || 0, cadastro: l.cadastro, alteracao: l.alteracao,
		tipos: tipos.map((t) => ({
			id: Number(t.id), titulo: t.titulo || '', descricao: t.descricao || '', duracao: Number(t.duracao) || 30, local: t.local || '',
			confirmarAutomatico: t.confirmar === 'S', ativo: t.ativo === 'S',
		})),
		horarios: horarios.map((h) => ({ dia: Number(h.dia), inicio: h.inicio, fim: h.fim })),
	};
}

const doColaborador = (codigo, tr, travar) => carregar('COLABORADOR_ID = :c', { c: Number(codigo) || 0 }, tr, travar);

/** O link no formato da tela de configuração (os nomes de campo que a tela envia de volta). */
function paraTela(l) {
	return {
		existe: true, ativo: l.ativo, titulo: l.titulo, apresentacao: l.apresentacao, antecedencia_min: l.antecedencia, dias_janela: l.janela,
		// o código do link sai como "codigo": campos chamados token são retirados das respostas (utils/credenciais.js)
		intervalo_min: l.intervalo, limite_dia: l.limiteDia, horarios: l.horarios, codigo: l.token, alteracao: l.alteracao,
		tipos: l.tipos.map((t) => ({ id: t.id, titulo: t.titulo, descricao: t.descricao, duracao: t.duracao, local: t.local, confirmar_automatico: t.confirmarAutomatico, ativo: t.ativo })),
	};
}

/** Para o histórico de alterações (rótulos da tela). */
function paraHistorico(l) {
	if (!l) return {};
	const dias = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
	return {
		ativo: l.ativo ? 'Sim' : 'Não', titulo: l.titulo, apresentacao: l.apresentacao, antecedencia: `${l.antecedencia} min`, janela: `${l.janela} dias`,
		intervalo: `${l.intervalo} min`, limite: l.limiteDia ? String(l.limiteDia) : 'Sem limite',
		horarios: l.horarios.map((h) => `${dias[h.dia]} ${h.inicio}–${h.fim}`).join(', '),
		tipos: l.tipos.map((t) => `${t.titulo} (${t.duracao} min${t.local ? `, ${t.local}` : ''}${t.confirmarAutomatico ? ', confirma sozinho' : ''}${t.ativo ? '' : ', inativo'})`).join('; '),
	};
}
const ROTULOS_LINK = {
	ativo: 'Link ativo', titulo: 'Título', apresentacao: 'Apresentação', antecedencia: 'Antecedência mínima', janela: 'Dias à frente',
	intervalo: 'Intervalo entre reuniões', limite: 'Limite por dia', horarios: 'Horários livres', tipos: 'Tipos de reunião',
};

/** Configuração do link do usuário (ou a sugerida, ainda não gravada) com os pedidos pendentes. */
async function configuracao(usuario) {
	await exigirEstrutura();
	const l = await doColaborador(usuario.codigo);
	const [p] = await b.consultar(`SELECT COUNT(*) n FROM ${b.PRI()}.agenda_solicitacao WHERE COLABORADOR_ID = :c AND SITUACAO = 'P'`, { c: usuario.codigo });
	if (l) return { ...paraTela(l), pendentes: Number(p.n) || 0 };
	const c = await consulta.nomeColaborador(usuario.codigo);
	return { ...R.configuracaoInicial(c ? c.apelido : ''), existe: false, codigo: '', pendentes: Number(p.n) || 0 };
}

/** Grava a configuração do link do usuário (cria o link com um código novo na primeira vez). Devolve { antes, depois }. */
async function gravar(usuario, body, { transaction = null } = {}) {
	await exigirEstrutura();
	const d = R.normalizarConfiguracao(body);
	return b.emTransacao(transaction, async (tr) => {
		if (!(await consulta.nomeColaborador(usuario.codigo, tr))) throw new ErroBaixa(422, 'O seu usuário não está ligado a um colaborador cadastrado.');
		const antes = await doColaborador(usuario.codigo, tr, true);
		const agora = AGORA_SQL();
		const campos = {
			ativo: d.ativo ? 'S' : 'N', titulo: d.titulo, apresentacao: d.apresentacao, antecedencia: d.antecedencia, janela: d.janela,
			intervalo: d.intervalo, limite: d.limiteDia, usuario: usuario.codigo, agora,
		};
		let id = antes ? antes.id : 0;
		if (antes) {
			await b.executar(`UPDATE ${b.PRI()}.agenda_link SET ATIVO = :ativo, TITULO = :titulo, APRESENTACAO = :apresentacao, ANTECEDENCIA_MIN = :antecedencia,
				DIAS_JANELA = :janela, INTERVALO_MIN = :intervalo, LIMITE_DIA = :limite, USUARIO_ID = :usuario, DATA_ALTERACAO = :agora WHERE ID = :id`, { ...campos, id }, tr);
		} else {
			id = await b.inserir(`INSERT INTO ${b.PRI()}.agenda_link (COLABORADOR_ID, TOKEN, ATIVO, TITULO, APRESENTACAO, ANTECEDENCIA_MIN, DIAS_JANELA,
				INTERVALO_MIN, LIMITE_DIA, USUARIO_ID, DATA_CADASTRO) VALUES (:colaborador, :token, :ativo, :titulo, :apresentacao, :antecedencia, :janela,
				:intervalo, :limite, :usuario, :agora)`, { ...campos, colaborador: usuario.codigo, token: gerarToken() }, tr);
		}
		// Tipos: os que vieram com o código de um tipo do link são alterados; os novos, incluídos; os que saíram, apagados
		// (os pedidos guardam o título do tipo, então não perdem a informação)
		const existentes = new Set((antes ? antes.tipos : []).map((t) => t.id));
		const mantidos = [];
		for (const t of d.tipos) {
			const v = { titulo: t.titulo, descricao: t.descricao, duracao: t.duracao, local: t.local, confirmar: t.confirmarAutomatico ? 'S' : 'N', ativo: t.ativo ? 'S' : 'N', ordem: t.ordem, link: id };
			if (t.id && existentes.has(t.id)) {
				await b.executar(`UPDATE ${b.PRI()}.agenda_link_tipo SET TITULO = :titulo, DESCRICAO = :descricao, DURACAO_MIN = :duracao, LOCAL = :local,
					CONFIRMAR_AUTOMATICO = :confirmar, ATIVO = :ativo, ORDEM = :ordem WHERE ID = :id AND LINK_ID = :link`, { ...v, id: t.id }, tr);
				mantidos.push(t.id);
			} else {
				mantidos.push(await b.inserir(`INSERT INTO ${b.PRI()}.agenda_link_tipo (LINK_ID, TITULO, DESCRICAO, DURACAO_MIN, LOCAL, CONFIRMAR_AUTOMATICO, ATIVO, ORDEM)
					VALUES (:link, :titulo, :descricao, :duracao, :local, :confirmar, :ativo, :ordem)`, v, tr));
			}
		}
		await b.executar(`DELETE FROM ${b.PRI()}.agenda_link_tipo WHERE LINK_ID = :link ${mantidos.length ? 'AND ID NOT IN (:mantidos)' : ''}`, { link: id, mantidos }, tr);
		await b.executar(`DELETE FROM ${b.PRI()}.agenda_link_horario WHERE LINK_ID = :link`, { link: id }, tr);
		for (const h of d.horarios) {
			await b.inserir(`INSERT INTO ${b.PRI()}.agenda_link_horario (LINK_ID, DIA_SEMANA, HORA_INICIO, HORA_FIM) VALUES (:link, :dia, :inicio, :fim)`,
				{ link: id, dia: h.dia, inicio: `${R.horaDosMinutos(h.inicio)}:00`, fim: `${R.horaDosMinutos(h.fim)}:00` }, tr);
		}
		const depois = await doColaborador(usuario.codigo, tr);
		return { antes, depois };
	});
}

/** Gera um código novo para o link (o endereço anterior deixa de funcionar). */
async function novoCodigo(usuario) {
	await exigirEstrutura();
	const l = await doColaborador(usuario.codigo);
	if (!l) throw new ErroBaixa(404, 'Grave a configuração do link antes de gerar um código novo.');
	await b.executar(`UPDATE ${b.PRI()}.agenda_link SET TOKEN = :token, USUARIO_ID = :u, DATA_ALTERACAO = :agora WHERE ID = :id`,
		{ token: gerarToken(), u: usuario.codigo, agora: AGORA_SQL(), id: l.id });
	return doColaborador(usuario.codigo);
}

/* ---------- Ocupação ---------- */

/** Compromissos do colaborador e pedidos pendentes que cruzam o período ("AAAA-MM-DD HH:MM:SS"). */
async function ocupados(colaborador, inicio, fim, tr = null) {
	const agenda = await b.consultar(`SELECT DATE_FORMAT(inicio_compromisso, '%Y-%m-%d %H:%i:%s') inicio,
			DATE_FORMAT(GREATEST(fim_compromisso, inicio_compromisso), '%Y-%m-%d %H:%i:%s') fim
		FROM ${b.PRI()}.agenda WHERE LIG_ID_COLABORADOR = :c AND inicio_compromisso < :fim AND GREATEST(fim_compromisso, inicio_compromisso) > :inicio`,
	{ c: colaborador, inicio, fim }, tr);
	const pedidos = await b.consultar(`SELECT DATE_FORMAT(INICIO, '%Y-%m-%d %H:%i:%s') inicio, DATE_FORMAT(FIM, '%Y-%m-%d %H:%i:%s') fim
		FROM ${b.PRI()}.agenda_solicitacao WHERE COLABORADOR_ID = :c AND SITUACAO = 'P' AND INICIO < :fim AND FIM > :inicio`, { c: colaborador, inicio, fim }, tr);
	return [...agenda, ...pedidos];
}

/** Reuniões pelo link (pendentes ou aceitas) por dia, para o limite diário. */
async function porDia(linkId, inicio, fim, tr = null) {
	const r = await b.consultar(`SELECT DATE_FORMAT(INICIO, '%Y-%m-%d') d, COUNT(*) n FROM ${b.PRI()}.agenda_solicitacao
		WHERE LINK_ID = :l AND SITUACAO IN ('P', 'A') AND INICIO >= :inicio AND INICIO < :fim GROUP BY d`, { l: linkId, inicio, fim }, tr);
	return Object.fromEntries(r.map((x) => [x.d, Number(x.n)]));
}

/** Horários ocupados no Google Agenda do colaborador (sem o Google conectado ou com falha: nenhum). */
async function ocupadosGoogle(colaborador, de, ate) {
	const { mapa } = await require('./google/servico').ocupacoes([colaborador], de, ate);
	return (mapa.get(Number(colaborador)) || []).map((o) => ({ inicio: o.inicio, fim: o.fim }));
}

/** Período lido para o cálculo (com a margem do intervalo e do dia anterior/seguinte). */
function periodoDisponibilidade(l, primeiroDia, dias) {
	const ini = R.minutosDaData(primeiroDia);
	const margem = Math.max(l.intervalo, 0) + 24 * 60;
	return { de: R.deMinutos(ini - margem).completo, ate: R.deMinutos(ini + dias * 1440 + margem).completo };
}

/**
 * Parâmetros do cálculo de horários livres para o link, o tipo e o período (com a ocupação lida do banco e a do
 * Google Agenda). externos: ocupações do Google já lidas (dentro de transação o Google não é chamado).
 */
async function parametrosDisponibilidade(l, tipo, primeiroDia, dias, tr = null, externos = null) {
	const { de, ate } = periodoDisponibilidade(l, primeiroDia, dias);
	const google = externos || (tr ? [] : await ocupadosGoogle(l.colaborador, de, ate));
	return {
		link: { antecedencia: l.antecedencia, janela: l.janela, intervalo: l.intervalo, limiteDia: l.limiteDia },
		horarios: l.horarios.map((h) => ({ dia: h.dia, inicio: R.minutosDaHora(h.inicio), fim: R.minutosDaHora(h.fim) })),
		duracao: tipo.duracao,
		ocupados: [...(await ocupados(l.colaborador, de, ate, tr)), ...google],
		porDia: await porDia(l.id, de, ate, tr),
		agora: R.agoraBrasilia(),
	};
}

/* ---------- Página pública ---------- */

/** Link ativo de colaborador ativo, com ao menos um tipo ativo (null em qualquer outro caso: a página dá o mesmo 404). */
async function localizarPublico(token) {
	if (!TOKEN_FORMATO.test(String(token || ''))) return null;
	if (!(await disponivel())) return null;
	const l = await carregar('TOKEN = :t', { t: String(token) });
	if (!l || !l.ativo || l.token !== String(token)) return null;
	const [c] = await b.consultar(`SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), NOME) nome, TRIM(EMAIL) email FROM ${b.PUB()}.cad_vend
		WHERE CODIGO = :c AND ATIVO = 'S' AND BLOQUEADO = 'N'`, { c: l.colaborador });
	if (!c) return null;
	l.tipos = l.tipos.filter((t) => t.ativo);
	if (!l.tipos.length || !l.horarios.length) return null;
	return { ...l, colaboradorNome: c.nome || '', colaboradorEmail: String(c.email || '').replace(/=/g, '@') };
}

/** Nome da empresa para a página e os e-mails (a do CNPJ do link, ou a primeira ativa). */
async function empresa() {
	try {
		const e = await require('../../../utils/parametros_cliente').empresaDoLogin();
		return e ? { filial: Number(e.filial), nome: String(e.nome_fantasia || e.razao_social || '').trim() } : { filial: 0, nome: '' };
	} catch (erro) {
		return { filial: 0, nome: '' };
	}
}

/** Dados da página: quem, empresa, título, apresentação e tipos de reunião (sem nada da agenda). */
async function abrirPublico(l) {
	const e = await empresa();
	const hoje = R.deMinutos(R.agoraBrasilia()).data;
	return {
		colaborador: l.colaboradorNome, empresa: e.nome, titulo: l.titulo || `Agende uma conversa com ${l.colaboradorNome}`, apresentacao: l.apresentacao,
		tipos: l.tipos.map((t) => ({ id: t.id, titulo: t.titulo, descricao: t.descricao, duracao: t.duracao, local: t.local })),
		hoje, ultimo_dia: R.deMinutos(R.minutosDaData(hoje) + l.janela * 1440).data, fuso: 'Horário de Brasília',
	};
}

function tipoDoLink(l, id) {
	const t = l.tipos.find((x) => x.id === Number(id));
	if (!t) throw new ErroBaixa(422, 'Escolha um dos tipos de reunião da página.');
	return t;
}

/** Horários livres de 7 dias a partir de "inicio" (AAAA-MM-DD; sem ele, hoje). */
async function horariosPublicos(l, body = {}) {
	const tipo = tipoDoLink(l, body.tipo);
	const hoje = R.deMinutos(R.agoraBrasilia()).data;
	const inicio = R.minutosDaData(body.inicio) !== null && String(body.inicio).slice(0, 10) > hoje ? String(body.inicio).slice(0, 10) : hoje;
	const dias = 7;
	const p = await parametrosDisponibilidade(l, tipo, inicio, dias);
	return { tipo: tipo.id, duracao: tipo.duracao, dias: R.horariosLivres({ ...p, inicio, dias }) };
}

const COLUNAS_SOLICITACAO = `s.ID id, s.LINK_ID link, s.TIPO_ID tipo, s.COLABORADOR_ID colaborador, s.TIPO_TITULO tipo_titulo, s.LOCAL local,
	DATE_FORMAT(s.INICIO, '%Y-%m-%d %H:%i:%s') inicio, DATE_FORMAT(s.FIM, '%Y-%m-%d %H:%i:%s') fim, s.NOME nome, s.EMAIL email, s.TELEFONE telefone,
	s.EMPRESA empresa, s.ASSUNTO assunto, s.MENSAGEM mensagem, s.SITUACAO situacao, s.MOTIVO motivo, s.CANCELADO_POR cancelado_por,
	s.AGENDA_ID agenda, s.LEAD_ID lead, s.TOKEN_CANCELAR token_cancelar, s.PAGINA pagina, s.EMAIL_SITUACAO email_situacao,
	DATE_FORMAT(s.DATA_CADASTRO, '%Y-%m-%d %H:%i') cadastro, DATE_FORMAT(s.DATA_RESPOSTA, '%Y-%m-%d %H:%i') resposta`;

function solicitacaoDe(r) {
	return r ? {
		...r, id: Number(r.id), link: Number(r.link), tipo: Number(r.tipo) || 0, colaborador: Number(r.colaborador), agenda: Number(r.agenda) || 0,
		lead: Number(r.lead) || 0, mensagem: r.mensagem || '', situacao_nome: R.SITUACOES[r.situacao] || r.situacao,
	} : null;
}

async function solicitacao(onde, params, tr = null, travar = false) {
	const [r] = await b.consultar(`SELECT ${COLUNAS_SOLICITACAO} FROM ${b.PRI()}.agenda_solicitacao s WHERE ${onde} ${travar ? 'FOR UPDATE' : ''}`, params, tr);
	return solicitacaoDe(r);
}

/** Lead com o mesmo e-mail (o mais recente), quando a base tem o CRM. */
async function leadDoEmail(emailPedido, tr) {
	const e = await consulta.estrutura();
	if (!e.tabelas.has('crm_lead') || !emailPedido) return 0;
	const [l] = await b.consultar(`SELECT ID_LEAD id FROM ${b.PRI()}.crm_lead WHERE EMAIL = :e ORDER BY ID_LEAD DESC LIMIT 1`, { e: emailPedido }, tr);
	return l ? Number(l.id) : 0;
}

const paraCampo = (sql) => String(sql).slice(0, 16).replace(' ', 'T');

/** Aceita o pedido (na transação): cria o compromisso na agenda do colaborador e liga o lead do mesmo e-mail. */
async function aceitarNaTransacao(s, usuarioId, tr) {
	const lead = await leadDoEmail(s.email, tr);
	const r = await gravacao.incluir({
		assunto: R.assuntoCompromisso(s), local: s.local, descricao: R.descricaoCompromisso(s),
		inicio: paraCampo(s.inicio), fim: paraCampo(s.fim), responsavel: s.colaborador, envolvidos: [], lead, cor: COR_COMPROMISSO,
	}, { transaction: tr });
	await b.executar(`UPDATE ${b.PRI()}.agenda_solicitacao SET SITUACAO = 'A', AGENDA_ID = :agenda, LEAD_ID = :lead, DATA_RESPOSTA = :agora,
		USUARIO_RESPOSTA = :u WHERE ID = :id`, { agenda: r.id, lead: lead || null, agora: AGORA_SQL(), u: usuarioId || null, id: s.id }, tr);
	return r.id;
}

/**
 * Pedido feito na página. meta: { ip, navegador, pagina }. Na transação, o link fica travado (dois pedidos ao mesmo
 * tempo não pegam o mesmo horário) e o horário é conferido de novo. Devolve a solicitação gravada.
 */
async function solicitar(l, body, meta = {}) {
	const p = R.normalizarPedido(body);
	const tipo = tipoDoLink(l, p.tipo);
	const fim = p.inicio + tipo.duracao;
	const pagina = /^https?:\/\/[^\s"'<>]{1,990}$/i.test(String(meta.pagina || '')) ? String(meta.pagina) : '';
	const dia = R.deMinutos(p.inicio).data;
	// o Google é lido antes da transação (não segura a trava do link esperando a rede)
	const per = periodoDisponibilidade(l, dia, 1);
	const google = await ocupadosGoogle(l.colaborador, per.de, per.ate);
	return b.emTransacao(null, async (tr) => {
		await b.consultar(`SELECT ID FROM ${b.PRI()}.agenda_link WHERE ID = :id FOR UPDATE`, { id: l.id }, tr);
		const par = await parametrosDisponibilidade(l, tipo, dia, 1, tr, google);
		if (!R.horarioDisponivel(p.inicio, par)) {
			throw new ErroBaixa(409, 'Esse horário não está mais disponível. Escolha outro horário.');
		}
		const id = await b.inserir(`INSERT INTO ${b.PRI()}.agenda_solicitacao (LINK_ID, TIPO_ID, COLABORADOR_ID, TIPO_TITULO, LOCAL, INICIO, FIM, NOME, EMAIL,
				TELEFONE, EMPRESA, ASSUNTO, MENSAGEM, SITUACAO, TOKEN_CANCELAR, PAGINA, IP, NAVEGADOR, DATA_CADASTRO)
			VALUES (:link, :tipo, :colaborador, :tipoTitulo, :local, :inicio, :fim, :nome, :email, :telefone, :empresa, :assunto, :mensagem, 'P',
				:cancelar, :pagina, :ip, :navegador, :agora)`, {
			link: l.id, tipo: tipo.id, colaborador: l.colaborador, tipoTitulo: tipo.titulo, local: tipo.local,
			inicio: R.deMinutos(p.inicio).completo, fim: R.deMinutos(fim).completo, nome: p.nome, email: p.email, telefone: p.telefone,
			empresa: p.empresa, assunto: p.assunto, mensagem: p.mensagem, cancelar: gerarToken(), pagina,
			ip: String(meta.ip || '').slice(0, 45), navegador: String(meta.navegador || '').slice(0, 255), agora: AGORA_SQL(),
		}, tr);
		let s = await solicitacao('s.ID = :id', { id }, tr);
		if (tipo.confirmarAutomatico) {
			await aceitarNaTransacao(s, null, tr);
			s = await solicitacao('s.ID = :id', { id }, tr);
		}
		return s;
	});
}

/** Pedido do link pelo código de cancelamento (null se não é deste link). */
async function solicitacaoParaCancelar(l, tokenCancelar, tr = null, travar = false) {
	if (!TOKEN_FORMATO.test(String(tokenCancelar || ''))) return null;
	const s = await solicitacao('s.TOKEN_CANCELAR = :t AND s.LINK_ID = :l', { t: String(tokenCancelar), l: l.id }, tr, travar);
	return s && s.token_cancelar === String(tokenCancelar) ? s : null;
}

/** Resumo do pedido para a página de cancelamento (sem dados de quem pediu além do nome). */
function resumoPublico(s) {
	const agora = R.agoraBrasilia();
	return {
		situacao: s.situacao, situacao_nome: s.situacao_nome, tipo: s.tipo_titulo, local: s.local, inicio: s.inicio, fim: s.fim,
		quando: R.periodoPorExtenso(s.inicio, s.fim), nome: s.nome,
		pode_cancelar: ['P', 'A'].includes(s.situacao) && R.minutosDe(s.inicio) > agora,
	};
}

/** Cancelamento por quem pediu (link do e-mail): pendente ou aceito e ainda por vir. Apaga o compromisso criado. */
async function cancelarPublico(l, tokenCancelar, motivo) {
	return b.emTransacao(null, async (tr) => {
		const s = await solicitacaoParaCancelar(l, tokenCancelar, tr, true);
		if (!s) return null;
		if (!resumoPublico(s).pode_cancelar) throw new ErroBaixa(409, s.situacao === 'C' ? 'Esta reunião já foi cancelada.' : 'Esta reunião não pode mais ser cancelada por aqui.');
		if (s.agenda) await excluirCompromisso(s.agenda, tr);
		await b.executar(`UPDATE ${b.PRI()}.agenda_solicitacao SET SITUACAO = 'C', CANCELADO_POR = 'S', MOTIVO = :motivo, DATA_RESPOSTA = :agora WHERE ID = :id`,
			{ motivo: String(motivo || '').trim().slice(0, R.LIMITES.motivo), agora: AGORA_SQL(), id: s.id }, tr);
		return { antes: s, depois: await solicitacao('s.ID = :id', { id: s.id }, tr) };
	});
}

/** Exclui o compromisso criado pelo pedido (se ainda existe). */
async function excluirCompromisso(agendaId, tr) {
	const [existe] = await b.consultar(`SELECT ID_AGENDA id FROM ${b.PRI()}.agenda WHERE ID_AGENDA = :id`, { id: agendaId }, tr);
	if (existe) await gravacao.excluir(agendaId, { codigo: 0, pode: { outros: true } }, { transaction: tr });
}

/* ---------- Pedidos na tela do colaborador ---------- */

/** Pedidos do usuário (os dele): situação P (padrão), A, R, C ou "todas"; do período, quando informado. */
async function listarSolicitacoes(usuario, q = {}) {
	await exigirEstrutura();
	const situacao = String(q.situacao || 'P').toUpperCase();
	const filtros = ['s.COLABORADOR_ID = :c'];
	const params = { c: usuario.codigo };
	if (R.SITUACOES[situacao]) { filtros.push('s.SITUACAO = :s'); params.s = situacao; }
	if (R.minutosDaData(q.inicio) !== null && R.minutosDaData(q.fim) !== null) {
		filtros.push('s.INICIO < :fim AND s.FIM > :inicio');
		params.inicio = `${String(q.inicio).slice(0, 10)} 00:00:00`;
		params.fim = `${String(q.fim).slice(0, 10)} 00:00:00`;
	}
	const ordem = situacao === 'P' ? 's.INICIO' : 's.INICIO DESC';
	const r = await b.consultar(`SELECT ${COLUNAS_SOLICITACAO} FROM ${b.PRI()}.agenda_solicitacao s WHERE ${filtros.join(' AND ')} ORDER BY ${ordem} LIMIT 200`, params);
	return r.map((x) => {
		const s = solicitacaoDe(x);
		delete s.token_cancelar;
		delete s.pagina;
		return { ...s, quando: R.periodoPorExtenso(s.inicio, s.fim) };
	});
}

/** Pedido do usuário travado para responder (404 se é de outro colaborador). */
async function pedidoDoUsuario(id, usuario, tr) {
	const s = await solicitacao('s.ID = :id', { id: Number(id) || 0 }, tr, true);
	if (!s || s.colaborador !== usuario.codigo) throw new ErroBaixa(404, 'Pedido de reunião não encontrado.');
	if (s.situacao !== 'P') throw new ErroBaixa(409, `Este pedido já está ${s.situacao_nome.toLowerCase()}. Atualize a lista.`);
	return s;
}

/** Aceita o pedido pendente: cria o compromisso. Devolve { antes, depois }. */
async function aceitar(id, usuario) {
	await exigirEstrutura();
	return b.emTransacao(null, async (tr) => {
		const s = await pedidoDoUsuario(id, usuario, tr);
		if (R.minutosDe(s.inicio) <= R.agoraBrasilia()) throw new ErroBaixa(409, 'O horário deste pedido já passou. Recuse o pedido para avisar quem pediu.');
		await aceitarNaTransacao(s, usuario.codigo, tr);
		return { antes: s, depois: await solicitacao('s.ID = :id', { id: s.id }, tr) };
	});
}

/** Recusa o pedido pendente (o motivo vai no e-mail a quem pediu). Devolve { antes, depois }. */
async function recusar(id, usuario, motivo) {
	await exigirEstrutura();
	return b.emTransacao(null, async (tr) => {
		const s = await pedidoDoUsuario(id, usuario, tr);
		await b.executar(`UPDATE ${b.PRI()}.agenda_solicitacao SET SITUACAO = 'R', MOTIVO = :motivo, DATA_RESPOSTA = :agora, USUARIO_RESPOSTA = :u WHERE ID = :id`,
			{ motivo: String(motivo || '').trim().slice(0, R.LIMITES.motivo), agora: AGORA_SQL(), u: usuario.codigo, id: s.id }, tr);
		return { antes: s, depois: await solicitacao('s.ID = :id', { id: s.id }, tr) };
	});
}

/** Pedido aceito ligado ao compromisso (pelo código de qualquer linha do grupo), antes de excluir o compromisso. */
async function pedidoDoCompromisso(agendaId) {
	if (!(await disponivel())) return null;
	const [linha] = await b.consultar(`SELECT ID_AGENDA id, lig_id_agenda FROM ${b.PRI()}.agenda WHERE ID_AGENDA = :id`, { id: Number(agendaId) || 0 });
	if (!linha) return null;
	const grupo = Number(linha.lig_id_agenda) || Number(linha.id);
	return solicitacao("s.AGENDA_ID = :g AND s.SITUACAO = 'A'", { g: grupo });
}

/** O colaborador excluiu da agenda o compromisso de um pedido aceito: o pedido vira cancelado (pelo colaborador). */
async function cancelarPeloColaborador(s, usuario) {
	await b.executar(`UPDATE ${b.PRI()}.agenda_solicitacao SET SITUACAO = 'C', CANCELADO_POR = 'C', DATA_RESPOSTA = :agora, USUARIO_RESPOSTA = :u WHERE ID = :id AND SITUACAO = 'A'`,
		{ agora: AGORA_SQL(), u: usuario.codigo, id: s.id });
	return solicitacao('s.ID = :id', { id: s.id });
}

/* ---------- Avisos ---------- */

/** Link de cancelamento enviado a quem pediu (a página do link + /cancelar/<código>). */
const linkCancelar = (s) => (s.pagina && ['P', 'A'].includes(s.situacao) ? `${s.pagina.replace(/\/+$/, '')}/cancelar/${s.token_cancelar}` : '');

/**
 * E-mail a quem pediu (recebido, confirmado, recusado ou cancelado), pelo servidor de e-mail da empresa. Nunca falha:
 * o resultado fica em agenda_solicitacao.EMAIL_SITUACAO (vazio = enviado) e volta em { ok, erro }. conviteCancelado: a pessoa
 * já tinha recebido o convite (pedido aceito), então o cancelamento leva o .ics que tira o evento da agenda dela.

 */
/**
 * Reunião aceita: envia o compromisso ao Google Agenda do colaborador na hora (sem esperar a rotina) e, quando o local
 * do tipo pede videochamada (vazio ou "online", "meet"...), cria o Google Meet. Devolve o link do Meet ('' sem ele).
 */
async function reuniaoNoGoogle(s) {
	if (!s || !s.agenda) return '';
	const G = require('./google');
	const r = await G.servico.sincronizarColaboradores([s.colaborador], { meet: G.regras.pedeMeet(s.local) ? s.agenda : 0 });
	return (r[s.colaborador] && r[s.colaborador].meet) || '';
}

async function enviarEmail(evento, s, { conviteCancelado = false, meet = '' } = {}) {
	let resultado;
	try {
		const e = await empresa();
		const c = await b.consultar(`SELECT COALESCE(NULLIF(TRIM(APELIDO), ''), NOME) nome, TRIM(EMAIL) email FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: s.colaborador });
		const colaborador = c[0] ? c[0].nome : '';
		const emailColaborador = c[0] ? String(c[0].email || '').replace(/=/g, '@').split(/[;,]/)[0].trim() : '';
		const smtp = e.filial ? await require('../../../controllers/financeiro/faturamento_acoes').smtpDaEmpresa(e.filial) : { erro: 'Nenhuma empresa ativa.' };
		if (smtp.erro) {
			resultado = { ok: false, erro: smtp.erro };
		} else {
			const m = R.email(evento, { s, colaborador, empresa: e.nome || smtp.empresa, linkCancelar: linkCancelar(s), meet });
			const anexos = [];
			if (evento === 'confirmado' || (evento === 'cancelado' && conviteCancelado)) {
				anexos.push({
					filename: 'convite.ics', contentType: `text/calendar; charset=utf-8; method=${evento === 'confirmado' ? 'REQUEST' : 'CANCEL'}`,
					content: R.convite({
						uid: `agenda-solicitacao-${s.id}@saxweb`, inicio: s.inicio, fim: s.fim, titulo: `${s.tipo_titulo || 'Reunião'} - ${colaborador}`,
						descricao: [s.assunto || '', meet ? `Videochamada: ${meet}` : ''].filter(Boolean).join('\n'), local: meet || s.local, organizador: { nome: colaborador, email: emailColaborador || smtp.de.address },
						convidado: { nome: s.nome, email: s.email }, metodo: evento === 'confirmado' ? 'REQUEST' : 'CANCEL', sequencia: evento === 'confirmado' ? 0 : 1,
					}),
				});
			}
			await nodemailer.createTransport(smtp.transporte).sendMail({
				from: smtp.de, to: s.email, subject: m.assunto, html: m.html, attachments: anexos,
				...(R.EMAIL_VALIDO.test(emailColaborador) ? { replyTo: emailColaborador } : {}),
			});
			resultado = { ok: true };
		}
	} catch (erro) {
		resultado = { ok: false, erro: `O servidor de e-mail não aceitou o envio (${erro.message}).` };
	}
	try {
		await b.executar(`UPDATE ${b.PRI()}.agenda_solicitacao SET EMAIL_SITUACAO = :e WHERE ID = :id`, { e: resultado.ok ? '' : String(resultado.erro).slice(0, 255), id: s.id });
	} catch (erro) { /* o pedido já está gravado; o aviso fica só no retorno */ }
	if (!resultado.ok) console.error(`[Agenda - link] e-mail "${evento}" do pedido ${s.id} não enviado: ${resultado.erro}`);
	return resultado;
}

/** Aviso no sino do colaborador (pedido novo, confirmado sozinho ou cancelado por quem pediu). */
async function notificar(evento, s) {
	const titulos = {
		novo: ['Pedido de reunião', `${s.nome} pediu uma reunião (${s.tipo_titulo}) para ${R.periodoPorExtenso(s.inicio, s.fim)}. Abra a agenda para aceitar ou recusar.`],
		confirmado: ['Reunião marcada pelo link', `${s.nome} marcou ${s.tipo_titulo} para ${R.periodoPorExtenso(s.inicio, s.fim)}. Já está na sua agenda.`],
		cancelado: ['Reunião cancelada', `${s.nome} cancelou ${s.tipo_titulo} de ${R.periodoPorExtenso(s.inicio, s.fim)}.${s.motivo ? ` Motivo: ${s.motivo}` : ''}`],
	};
	const [titulo, mensagem] = titulos[evento];
	try {
		await notificacao.criar(s.colaborador, { tipo: 'AGENDA', titulo, mensagem, link: `general/agenda?pedido=${s.id}`, registroTabela: 'agenda_solicitacao', registroId: s.id });
	} catch (erro) {
		console.error(`[Agenda - link] aviso do pedido ${s.id} não criado: ${erro.message}`);
	}
}

module.exports = {
	TOKEN_FORMATO, disponivel, configuracao, gravar, novoCodigo, paraTela, paraHistorico, ROTULOS_LINK, ocupados, localizarPublico, abrirPublico,
	horariosPublicos, solicitar, solicitacaoParaCancelar, resumoPublico, cancelarPublico, listarSolicitacoes, aceitar, recusar,
	pedidoDoCompromisso, cancelarPeloColaborador, enviarEmail, notificar, linkCancelar, reuniaoNoGoogle,
};
