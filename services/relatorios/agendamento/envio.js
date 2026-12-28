const nodemailer = require('nodemailer');
const { QueryTypes } = require('sequelize');
const db = require('../../../databases/sq_principal');
const bancoEmpresa = require('../../../utils/banco_empresa');
const contexto = require('../../../utils/contexto_requisicao');
const helper = require('../../../utils/helper.util');
const notificacao = require('../../../utils/notificacao');
const filiais = require('../../../utils/filiais_usuario');
const contador = require('../../geral/acesso_contador');
const contas = require('../../vendas/orcamento_email');
const definicoes = require('../definicao');
const motor = require('../motor');
const execucao = require('../execucao');
const acesso = require('../acesso');
const { anotar } = require('../registro');
const agenda = require('./agenda');
const arquivo = require('./arquivo');

/*
 * Envio agendado de Meus relatórios (docs/gerador_relatorios/01_analise.md, seção 14).
 *
 *   processar()   uma volta da rotina: põe na fila o que está na hora e envia a fila
 *   agora(id)     "Enviar agora": uma tentativa para cada destinatário, sem mudar o próximo envio
 *
 * Cada destinatário recebe o relatório gerado com as permissões e as empresas dele. A fila é a própria tabela de envios:
 * a chave única (agendamento, horário, destinatário) e a passagem PENDENTE > ENVIANDO impedem o envio em dobro. Envio
 * interrompido no meio (API reiniciada) vira erro e não é repetido, porque o e-mail pode já ter saído.
 */

const PRI = () => `${bancoEmpresa.prefixo()}_principal`;
const PUB = () => `${bancoEmpresa.prefixo()}_publico`;
const AG = () => `${PRI()}.relatorio_personalizado_agendamento`;
const DEST = () => `${AG()}_destinatario`;
const ENVIO = () => `${AG()}_envio`;
const consultar = (sql, replacements, transaction) => db.query(sql, { type: QueryTypes.SELECT, replacements, transaction });
/** Linhas alteradas por um UPDATE. */
const alterar = async (sql, replacements, transaction) => (await db.query(sql, { type: QueryTypes.UPDATE, replacements, transaction }))[1];

const TENTATIVAS = 3;
const ESPERA_MIN = 15;
const INTERROMPIDO_MIN = 30;
const FALHAS_PARA_SUSPENDER = 5;
const DIAS_HISTORICO = 90;
const LIMITE_ANEXO = 10 * 1024 * 1024;
const LOTE = 50;

const texto = (v) => String(v ?? '').trim();
const semTags = (v) => texto(v).replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const html = (v) => texto(v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Falha que uma nova tentativa não resolve (relatório, permissão, configuração). */
class Definitivo extends Error {}
class SemAcesso extends Error {}

/** Colaborador para receber ou agendar, ou null: { codigo, nome, email, ativo, supervisor, contador }. */
async function colaborador(codigo) {
	const [v] = await consultar(`SELECT CODIGO codigo, COALESCE(NULLIF(TRIM(NOME), ''), TRIM(APELIDO)) nome, TRIM(EMAIL) email, ATIVO ativo, BLOQUEADO bloqueado, SUPERVISOR supervisor
		FROM ${PUB()}.cad_vend WHERE CODIGO = :codigo`, { codigo: Number(codigo) || 0 });
	if (!v) return null;
	return { ...v, codigo: Number(v.codigo), ativo: v.ativo === 'S' && v.bloqueado !== 'S', supervisor: helper.ehSupervisor(v.supervisor), contador: (await contador.ler(v.codigo)).contador };
}

/** Roda com o acesso do colaborador, como se ele tivesse aberto a tela. Nunca com o de quem pediu o envio. */
function como(c, trabalho) {
	const supervisor = c.supervisor && !c.contador ? 'S' : 'N';
	const req = { userId: c.codigo, supervisor, restrito: false, acessadoPor: null, contador: c.contador, query: {}, body: {}, params: {}, headers: {} };
	return contexto.executar({ userId: c.codigo, supervisor, restrito: false, acessadoPor: null, integracao: null }, () => trabalho(req));
}

async function ler(id) {
	const [a] = await consultar(`SELECT a.ID id, a.RELATORIO_ID relatorio_id, a.USUARIO_ID usuario_id, a.FILIAL filial, a.FREQUENCIA frequencia, a.DIAS_SEMANA dias_semana,
		a.DIA_MES dia_mes, a.HORA hora, a.FORMATO formato, a.RESPOSTAS respostas, a.ASSUNTO assunto, a.MENSAGEM mensagem, a.ENVIAR_VAZIO enviar_vazio, a.ATIVO ativo,
		a.FALHAS_SEGUIDAS falhas, DATE_FORMAT(a.PROXIMO_ENVIO, '%Y-%m-%d %H:%i:%s') proximo_envio,
		r.NOME relatorio, r.FONTE fonte, r.DEFINICAO definicao, r.USUARIO_ID relatorio_dono, r.COMPARTILHADO compartilhado, r.ATIVO relatorio_ativo
		FROM ${AG()} a JOIN ${PRI()}.relatorio_personalizado r ON r.ID = a.RELATORIO_ID WHERE a.ID = :id`, { id: Number(id) || 0 });
	if (!a) return null;
	const json = (v) => { try { return JSON.parse(v) || {}; } catch (e) { return {}; } };
	return { ...a, definicao: json(a.definicao), respostas: json(a.respostas) };
}

/** Por que o agendamento não pode mais enviar, ou ''. */
async function impedimento(a) {
	if (a.relatorio_ativo !== 'S') return 'O relatório está inativo.';
	const dono = await colaborador(a.usuario_id);
	if (!dono || !dono.ativo) return 'Quem agendou o envio está inativo ou bloqueado.';
	if (dono.contador) return 'Quem agendou o envio passou a ter acesso de contador.';
	if (Number(a.relatorio_dono) !== dono.codigo && a.compartilhado !== 'S') return 'O relatório deixou de ser compartilhado com quem agendou o envio.';
	const pode = await como(dono, async (req) => (await acesso.pode(req, 'consultar')) && acesso.pode(req, 'agendar'));
	return pode ? '' : 'Quem agendou o envio não tem mais a permissão 1071.07 - Agendar envio.';
}

const avisar = (a, titulo, mensagem) => notificacao.criar(Number(a.usuario_id), {
	tipo: 'RELATORIO', titulo: `${titulo}: ${a.relatorio}`.slice(0, 150), mensagem, situacao: 'E', link: `general/custom_reports/view/${a.relatorio_id}`,
	registroTabela: 'relatorio_personalizado', registroId: a.relatorio_id,
}).catch((erro) => console.error('[Meus relatórios] aviso do envio:', erro.message));

async function suspender(a, motivo) {
	const mudou = await alterar(`UPDATE ${AG()} SET ATIVO = 'N', PROXIMO_ENVIO = NULL, MOTIVO_SUSPENSAO = :motivo WHERE ID = :id AND ATIVO = 'S'`, { id: a.id, motivo: motivo.slice(0, 255) });
	if (mudou) await avisar(a, 'Envio suspenso', `O envio agendado do relatório "${a.relatorio}" foi suspenso. ${motivo} Corrija e ative de novo em Mais ações > Envio por e-mail.`);
}

/* ------------------------------------------------------------------ fila */

const INSERIR = () => `INSERT IGNORE INTO ${ENVIO()} (AGENDAMENTO_ID, USUARIO_ID, PREVISTO, ORIGEM, SITUACAO, PROXIMA_TENTATIVA, ERRO)
	SELECT d.AGENDAMENTO_ID, d.USUARIO_ID, :previsto, :origem, :situacao, :agora, :erro FROM ${DEST()} d WHERE d.AGENDAMENTO_ID = :id`;
const enfileirar = (dados, transaction) => db.query(INSERIR(), { type: QueryTypes.INSERT, replacements: { situacao: 'PENDENTE', erro: null, ...dados }, transaction });

/** Põe na fila os agendamentos na hora e marca o próximo envio, na mesma transação. */
async function porNaFila(agora) {
	const naHora = await consultar(`SELECT ID id FROM ${AG()} WHERE ATIVO = 'S' AND PROXIMO_ENVIO <= :agora ORDER BY PROXIMO_ENVIO, ID LIMIT 200`, { agora });
	for (const { id } of naHora) {
		const a = await ler(id);
		if (!a || !a.proximo_envio) continue;
		const motivo = await impedimento(a);
		if (motivo) { await suspender(a, motivo); continue; }
		const previsto = a.proximo_envio;
		// API parada na hora do envio: envia ao voltar, mas só no mesmo dia
		const perdido = previsto.slice(0, 10) < agora.slice(0, 10);
		const nosso = await db.transaction(async (t) => {
			const mudou = await alterar(`UPDATE ${AG()} SET PROXIMO_ENVIO = :proximo WHERE ID = :id AND ATIVO = 'S' AND PROXIMO_ENVIO = :previsto`, { id, previsto, proximo: agenda.proximo(a, agora) }, t);
			if (!mudou) return false; // outro servidor já pegou
			await enfileirar({ id, previsto, agora, origem: 'AGENDADO', ...(perdido ? { situacao: 'ERRO', erro: 'O sistema estava parado no dia do envio.' } : {}) }, t);
			return true;
		});
		if (nosso && perdido) await avisar(a, 'Relatório não enviado', `O envio de ${previsto.slice(8, 10)}/${previsto.slice(5, 7)} do relatório "${a.relatorio}" não saiu porque o sistema estava parado naquele dia.`);
	}
}

/* ------------------------------------------------------------------ um envio */

/** Definição com as respostas gravadas; se as perguntas do relatório mudaram, as respostas não valem mais. */
function comRespostas(a) {
	const { periodo = null, valores = [] } = a.respostas;
	const atuais = definicoes.perguntas(a.definicao.filtro);
	const mudou = atuais.length !== valores.length || atuais.some((c, i) => c.campo !== valores[i].campo || c.operador !== valores[i].operador);
	const pergunta = !!a.definicao.periodo && a.definicao.periodo.perguntar === 'S';
	if (mudou || (pergunta && !periodo)) throw new Definitivo('As perguntas do relatório mudaram depois do agendamento. Abra o envio, responda de novo e salve.');
	return definicoes.responder(a.definicao, Object.fromEntries(valores.map((v, i) => [i, v.valor])), pergunta ? periodo : null);
}

/** Confere o acesso do colaborador ao relatório e devolve o que gerar. `req` é o de como(). */
async function abrirPara(a, req, hoje) {
	if (!(await acesso.pode(req, 'consultar')) || !(await acesso.pode(req, 'exportar'))) throw new SemAcesso('Sem a permissão 1071 - Meus relatórios, Consultar (01) e Exportar (05).');
	const { fonte, acesso: visivel, permitido } = await acesso.abrirFonte(req, a.fonte);
	const validado = definicoes.validar(comRespostas(a), fonte, { permitido, hoje });
	const liberadas = await filiais.permitidas(req);
	if (liberadas && !liberadas.length) throw new SemAcesso('Nenhuma empresa está liberada para este colaborador.');
	return { fonte, visivel, validado };
}

/** Gera o relatório com o acesso do destinatário. */
async function gerarPara(a, c, agora) {
	return como(c, async (req) => {
		const { fonte, visivel, validado } = await abrirPara(a, req, agora.slice(0, 10));
		const inicio = Date.now();
		const registro = { relatorio: a.relatorio_id, fonte: a.fonte, usuario: c.codigo, inicio: agora, origem: 'AGENDAMENTO', linhas: 0 };
		try {
			// Chave própria: o envio não disputa com o relatório que a pessoa está abrindo na tela
			const r = await execucao.executar(`envio-${c.codigo}`, (ler_) => motor.gerar(validado, fonte, visivel.onde, ler_, { arquivo: true }));
			await anotar({ ...registro, duracao: Date.now() - inicio, linhas: arquivo.quantidadeLinhas(r), situacao: 'CONCLUIDA' });
			return r;
		} catch (erro) {
			const doUsuario = erro instanceof definicoes.ErroRelatorio;
			if (!doUsuario || erro.status === 503) await anotar({ ...registro, duracao: Date.now() - inicio, situacao: doUsuario ? 'CANCELADA_POR_TEMPO' : 'ERRO' });
			throw erro;
		}
	});
}

/** Por que o colaborador não pode gerar o relatório, em lista vazia quando pode (conferência ao salvar o agendamento). */
async function motivosSemAcesso(a, c) {
	try {
		await como(c, (req) => abrirPara(a, req, agenda.agora().slice(0, 10)));
		return [];
	} catch (erro) {
		if (erro instanceof definicoes.ErroRelatorio) return erro.erros.map(semTags);
		if (erro instanceof SemAcesso || erro instanceof acesso.Negado || erro instanceof Definitivo) return [semTags(erro.message)];
		throw erro;
	}
}

/** Conta de orçamentos e pedidos da empresa ou, sem ela, a de notas. */
async function contaDe(filial) {
	const e = await contas.contaEmpresa(filial);
	const conta = e && ((e.orcamento && e.orcamento.conta) || (e.nfe && e.nfe.conta));
	if (!conta) throw new Definitivo(`A empresa ${filial} não tem conta de e-mail configurada. Configure em ${contas.CAMINHO_EMPRESA}.`);
	return { ...conta, empresa: e.nome };
}

function corpo(a, r, conta, dono, descricao) {
	const mensagem = texto(a.mensagem);
	const linhas = [`Relatório: ${a.relatorio}`, descricao, `Registros: ${Number(r.geral.quantidade).toLocaleString('pt-BR')}`];
	const rodape = `Envio automático do MaestriaTech, agendado por ${dono.nome}. O conteúdo segue as suas permissões no sistema. Para deixar de receber, fale com quem agendou.`;
	return {
		text: [mensagem, linhas.join('\n'), rodape, conta.assinatura].filter(Boolean).join('\n\n'),
		html: `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937;max-width:640px">
${mensagem ? `<p>${html(mensagem).replace(/\r?\n/g, '<br>')}</p>` : ''}
<h2 style="font-size:18px;color:#375265;margin:0 0 6px">${html(a.relatorio)}</h2>
<p style="margin:0 0 4px">${html(descricao)}</p>
<p style="margin:0 0 16px">${html(linhas[2])}</p>
<p style="font-size:12px;color:#4b5563;border-top:1px solid #d8dee5;padding-top:8px">${html(rodape)}</p>
${conta.assinatura ? `<p style="font-size:12px;color:#4b5563">${html(conta.assinatura).replace(/\r?\n/g, '<br>')}</p>` : ''}
</div>`,
	};
}

/** Gera e envia para um destinatário: { situacao, linhas }. */
async function enviarPara(a, usuario, agora) {
	const c = await colaborador(usuario);
	if (!c || !c.ativo) throw new SemAcesso('Colaborador inativo ou bloqueado.');
	if (c.contador) throw new SemAcesso('Acesso de contador não recebe relatórios por e-mail.');
	if (!contas.EMAIL_VALIDO.test(c.email)) throw new Definitivo('O colaborador não tem e-mail válido no cadastro.');
	const conta = await contaDe(a.filial);
	const r = await gerarPara(a, c, agora);
	const linhas = arquivo.quantidadeLinhas(r);
	if (!r.geral.quantidade && a.enviar_vazio !== 'S') return { situacao: 'VAZIO', linhas: 0 };
	const descricao = [arquivo.descreverPeriodo(r), texto(a.respostas.texto)].filter(Boolean).join(' · ');
	const anexo = await arquivo.gerar(r, a.formato, { titulo: a.relatorio, empresa: conta.empresa, descricao, quando: agora });
	if (anexo.content.length > LIMITE_ANEXO) throw new Definitivo('O arquivo passou de 10 MB. Reduza o período, use mais filtros ou mude para planilha Excel.');
	const dono = await colaborador(a.usuario_id);
	await nodemailer.createTransport(conta.transporte).sendMail({
		from: conta.de, to: { name: c.nome, address: c.email }, replyTo: contas.EMAIL_VALIDO.test(dono.email) ? { name: dono.nome, address: dono.email } : undefined,
		subject: texto(a.assunto) || a.relatorio, ...corpo(a, r, conta, dono, descricao), attachments: [anexo],
	});
	return { situacao: 'ENVIADO', linhas };
}

/** Tenta um item da fila e grava o resultado. */
async function tentar(item, agora) {
	const nosso = await alterar(`UPDATE ${ENVIO()} SET SITUACAO = 'ENVIANDO', TENTATIVAS = TENTATIVAS + 1, PROXIMA_TENTATIVA = :limite WHERE ID = :id AND SITUACAO = 'PENDENTE'`,
		{ id: item.id, limite: agenda.somarMinutos(agora, INTERROMPIDO_MIN) });
	if (!nosso) return;
	let fim;
	try {
		const a = await ler(item.agendamento_id);
		if (!a) return; // agendamento excluído: os envios saíram junto
		fim = { ...(await enviarPara(a, item.usuario_id, agora)), erro: null };
	} catch (erro) {
		const semAcesso = erro instanceof SemAcesso || erro instanceof acesso.Negado;
		const definitivo = semAcesso || erro instanceof Definitivo || (erro instanceof definicoes.ErroRelatorio && ![429, 503].includes(erro.status));
		const repetir = !definitivo && item.origem === 'AGENDADO' && Number(item.tentativas) + 1 < TENTATIVAS;
		const conhecido = definitivo || erro instanceof definicoes.ErroRelatorio;
		if (!conhecido) console.error(`[Meus relatórios] envio ${item.id}:`, erro.message);
		const doServidor = erro.responseCode || ['ECONNECTION', 'EAUTH', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'EENVELOPE', 'EMESSAGE', 'ECONNREFUSED'].includes(erro.code);
		const mensagem = conhecido ? semTags(erro.message) : doServidor ? `O servidor de e-mail não aceitou o envio: ${semTags(erro.message).replace(/[.\s]*$/, '')}.` : 'Não foi possível gerar ou enviar o relatório.';
		fim = { situacao: semAcesso ? 'SEM_ACESSO' : repetir ? 'PENDENTE' : 'ERRO', linhas: 0, erro: mensagem.slice(0, 500) };
	}
	const quando = agenda.agora();
	await alterar(`UPDATE ${ENVIO()} SET SITUACAO = :situacao, LINHAS = :linhas, ERRO = :erro, PROXIMA_TENTATIVA = :proxima, DATA_ENVIO = :enviado WHERE ID = :id`,
		{ id: item.id, situacao: fim.situacao, linhas: fim.linhas, erro: fim.erro, proxima: agenda.somarMinutos(quando, ESPERA_MIN), enviado: fim.situacao === 'ENVIADO' ? quando : null });
}

/* ------------------------------------------------------------------ fechamento */

const nomesDe = (lista) => lista.map((x) => x.nome || `colaborador ${x.usuario_id}`).join(', ');

/** Com todos os destinatários de um horário resolvidos: conta as falhas, avisa quem agendou e suspende depois de 5. */
async function fechar(agendamentoId, previsto) {
	const itens = await consultar(`SELECT e.USUARIO_ID usuario_id, e.SITUACAO situacao, e.ERRO erro, e.ORIGEM origem, (SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) FROM ${PUB()}.cad_vend v WHERE v.CODIGO = e.USUARIO_ID) nome,
		(SELECT x.SITUACAO FROM ${ENVIO()} x WHERE x.AGENDAMENTO_ID = e.AGENDAMENTO_ID AND x.USUARIO_ID = e.USUARIO_ID AND x.PREVISTO < e.PREVISTO ORDER BY x.PREVISTO DESC LIMIT 1) anterior
		FROM ${ENVIO()} e WHERE e.AGENDAMENTO_ID = :id AND e.PREVISTO = :previsto`, { id: agendamentoId, previsto });
	if (!itens.length || itens[0].origem !== 'AGENDADO' || itens.some((x) => ['PENDENTE', 'ENVIANDO'].includes(x.situacao))) return;
	const a = await ler(agendamentoId);
	if (!a) return;
	const erros = itens.filter((x) => x.situacao === 'ERRO');
	const chegou = itens.some((x) => ['ENVIADO', 'VAZIO'].includes(x.situacao));
	const falhas = chegou ? 0 : Number(a.falhas) + 1;
	await alterar(`UPDATE ${AG()} SET FALHAS_SEGUIDAS = :falhas WHERE ID = :id`, { id: a.id, falhas });
	// Sem acesso: avisa na primeira vez, não a cada envio
	const semAcesso = itens.filter((x) => x.situacao === 'SEM_ACESSO' && x.anterior !== 'SEM_ACESSO');
	const partes = [];
	if (erros.length) partes.push(`Não foi enviado para ${nomesDe(erros)}: ${erros[0].erro}`);
	if (semAcesso.length) partes.push(`${nomesDe(semAcesso)} não ${semAcesso.length === 1 ? 'recebe' : 'recebem'} este relatório: ${semAcesso[0].erro}`);
	if (falhas >= FALHAS_PARA_SUSPENDER) await suspender(a, `Foram ${falhas} envios seguidos sem chegar a ninguém. Último motivo: ${(erros[0] || itens[0]).erro || ''}`);
	else if (partes.length) await avisar(a, 'Relatório não enviado', partes.join(' '));
}

/** Envia os itens da fila que já podem ser tentados. */
async function enviarFila(agora, onde = "e.ORIGEM = 'AGENDADO'", valores = {}) {
	const fila = await consultar(`SELECT e.ID id, e.AGENDAMENTO_ID agendamento_id, e.USUARIO_ID usuario_id, e.TENTATIVAS tentativas, e.ORIGEM origem, DATE_FORMAT(e.PREVISTO, '%Y-%m-%d %H:%i:%s') previsto
		FROM ${ENVIO()} e WHERE e.SITUACAO = 'PENDENTE' AND e.PROXIMA_TENTATIVA <= :agora AND ${onde} ORDER BY e.PREVISTO, e.ID LIMIT ${LOTE}`, { agora, ...valores });
	const horarios = new Map();
	for (const item of fila) {
		await tentar(item, agenda.agora());
		horarios.set(`${item.agendamento_id} ${item.previsto}`, [item.agendamento_id, item.previsto]);
	}
	for (const [id, previsto] of horarios.values()) await fechar(id, previsto);
	return fila.length;
}

/** Envios que pararam no meio: podem ter chegado, então não são repetidos. */
async function encerrarInterrompidos(agora) {
	await alterar(`UPDATE ${ENVIO()} SET SITUACAO = 'ERRO', ERRO = 'O envio não começou porque o sistema foi reiniciado. Envie de novo.' WHERE SITUACAO = 'PENDENTE' AND ORIGEM = 'MANUAL' AND PROXIMA_TENTATIVA < :limite`,
		{ limite: agenda.somarMinutos(agora, -INTERROMPIDO_MIN) });
	const parados = await consultar(`SELECT ID id, AGENDAMENTO_ID agendamento_id, DATE_FORMAT(PREVISTO, '%Y-%m-%d %H:%i:%s') previsto FROM ${ENVIO()} WHERE SITUACAO = 'ENVIANDO' AND PROXIMA_TENTATIVA < :agora LIMIT ${LOTE}`, { agora });
	for (const p of parados) {
		await alterar(`UPDATE ${ENVIO()} SET SITUACAO = 'ERRO', ERRO = 'O envio foi interrompido. Confira com o destinatário se o e-mail chegou.' WHERE ID = :id AND SITUACAO = 'ENVIANDO'`, { id: p.id });
		await fechar(p.agendamento_id, p.previsto);
	}
}

async function processar({ agora = agenda.agora() } = {}) {
	await encerrarInterrompidos(agora);
	await porNaFila(agora);
	const enviados = await enviarFila(agora);
	await db.query(`DELETE FROM ${ENVIO()} WHERE PREVISTO < :limite LIMIT 500`, { replacements: { limite: `${agenda.somarDias(agora.slice(0, 10), -DIAS_HISTORICO)} 00:00:00` } });
	return enviados;
}

/** "Enviar agora": põe na fila e envia. Devolve o horário do envio (para acompanhar) e a promessa do envio. */
async function enviarAgora(id) {
	const previsto = agenda.agora();
	await enfileirar({ id, previsto, agora: previsto, origem: 'MANUAL' });
	const trabalho = enviarFila(previsto, "e.ORIGEM = 'MANUAL' AND e.AGENDAMENTO_ID = :id AND e.PREVISTO = :previsto", { id, previsto });
	return { previsto, trabalho };
}

module.exports = { processar, enviarAgora, impedimento, colaborador, como, ler, comRespostas, motivosSemAcesso, contaDe, Definitivo, AG, DEST, ENVIO, DIAS_HISTORICO };
