const { QueryTypes } = require('sequelize');
const db_principal = require('../../databases/sq_principal');
const auditoria = require('../../utils/auditoria');
const bancoEmpresa = require('../../utils/banco_empresa');
const filiais = require('../../utils/filiais_usuario');
const contas = require('../../services/vendas/orcamento_email');
const definicoes = require('../../services/relatorios/definicao');
const { Negado, exigir, rota, supervisor, usuarioDe } = require('../../services/relatorios/acesso');
const agenda = require('../../services/relatorios/agendamento/agenda');
const envio = require('../../services/relatorios/agendamento/envio');
const cron = require('../../services/relatorios/agendamento/cron');
const { interno } = require('./relatorio_personalizado');

/*
 * Envio agendado de Meus relatórios por e-mail (docs/gerador_relatorios/01_analise.md, seção 14). O envio em si fica em
 * services/relatorios/agendamento/envio.js.
 *
 *   GET    /relatorios_personalizados/:id/agendamentos              os meus (supervisor: todos)
 *   POST   /relatorios_personalizados/:id/agendamentos              novo
 *   PUT    /relatorios_personalizados/agendamentos/:agendamento     altera, ou só { ativo } para pausar e reativar
 *   DELETE /relatorios_personalizados/agendamentos/:agendamento
 *   POST   /relatorios_personalizados/agendamentos/:agendamento/enviar   envia agora
 *   GET    /relatorios_personalizados/agendamentos/:agendamento/envios   histórico
 *   GET    /relatorios_personalizados/agendamentos/opcoes
 */

const P = () => bancoEmpresa.prefixo();
const { AG, DEST, ENVIO } = envio;
const consultar = (sql, replacements) => db_principal.query(sql, { type: QueryTypes.SELECT, replacements });
const nome = (coluna) => `(SELECT COALESCE(NULLIF(TRIM(v.NOME), ''), v.APELIDO) FROM ${P()}_publico.cad_vend v WHERE v.CODIGO = ${coluna})`;
const { semHtml } = interno;

const FORMATOS = { XLSX: 'Planilha Excel (XLSX)', CSV: 'CSV', PDF: 'PDF' };
const MAX_DESTINATARIOS = 10;
const LOG = {
	tabela: 'relatorio_personalizado', entidade: 'Envio agendado do relatório',
	rotulos: {
		quando: 'Envio: quando', formato: 'Envio: formato', filial: 'Envio: empresa do e-mail', destinatarios: 'Envio: destinatários', assunto: 'Envio: assunto',
		mensagem: 'Envio: mensagem', enviar_vazio: 'Envio: mesmo sem registros', perguntas: 'Envio: período e respostas', ativo: 'Envio: ativo',
	},
};
const naoEncontrado = () => new definicoes.ErroRelatorio('Envio agendado não encontrado.', 404);

const COLUNAS = () => `a.ID id, a.RELATORIO_ID relatorio_id, a.USUARIO_ID usuario_id, ${nome('a.USUARIO_ID')} usuario_nome, a.FILIAL filial, a.FREQUENCIA frequencia,
	a.DIAS_SEMANA dias_semana, a.DIA_MES dia_mes, a.HORA hora, a.FORMATO formato, a.RESPOSTAS respostas, a.ASSUNTO assunto, a.MENSAGEM mensagem,
	a.ENVIAR_VAZIO enviar_vazio, a.ATIVO ativo, a.MOTIVO_SUSPENSAO motivo_suspensao, DATE_FORMAT(a.PROXIMO_ENVIO, '%Y-%m-%d %H:%i') proximo_envio`;

/** Junta os destinatários e o texto da frequência. */
async function completar(linhas) {
	if (!linhas.length) return [];
	const pessoas = await consultar(`SELECT d.AGENDAMENTO_ID agendamento, d.USUARIO_ID codigo, ${nome('d.USUARIO_ID')} nome FROM ${DEST()} d WHERE d.AGENDAMENTO_ID IN (:ids) ORDER BY nome`, { ids: linhas.map((l) => l.id) });
	return linhas.map((l) => {
		let respostas = {};
		try { respostas = JSON.parse(l.respostas) || {}; } catch (e) { /* sem respostas */ }
		return { ...l, respostas, quando: agenda.descrever(l), destinatarios: pessoas.filter((p) => p.agendamento === l.id).map((p) => ({ codigo: p.codigo, nome: p.nome || `Colaborador ${p.codigo}` })) };
	});
}

/** O agendamento de quem pede, ou qualquer um para supervisor (404 nos demais). */
async function ler(req, id) {
	const linhas = await consultar(`SELECT ${COLUNAS()} FROM ${AG()} a WHERE a.ID = :id ${supervisor(req) ? '' : 'AND a.USUARIO_ID = :usuario'}`, { id: Number(id) || 0, usuario: usuarioDe(req) });
	if (!linhas.length) throw naoEncontrado();
	return (await completar(linhas))[0];
}

const exigirAgendar = (req) => exigir(req, 'agendar', 'agendar o envio de relatórios');

module.exports.index = rota('listar os envios agendados', async (req, res) => {
	const r = await interno.lerRelatorio(req, req.params.id);
	const linhas = await consultar(`SELECT ${COLUNAS()}, (SELECT DATE_FORMAT(MAX(e.DATA_ENVIO), '%Y-%m-%d %H:%i') FROM ${ENVIO()} e WHERE e.AGENDAMENTO_ID = a.ID AND e.SITUACAO = 'ENVIADO') ultimo_envio
		FROM ${AG()} a WHERE a.RELATORIO_ID = :id ${supervisor(req) ? '' : 'AND a.USUARIO_ID = :usuario'} ORDER BY a.ATIVO, a.PROXIMO_ENVIO, a.ID`, { id: r.id, usuario: usuarioDe(req) });
	const limite = agenda.somarMinutos(agenda.agora(), -15);
	const data = (await completar(linhas)).map((l) => ({ ...l, atrasado: l.ativo === 'S' && !!l.proximo_envio && `${l.proximo_envio}:00` < limite }));
	res.json({ data });
});

/** Empresas liberadas para o usuário, com a conta de e-mail que envia (ou o que falta). */
module.exports.opcoes = rota('carregar as opções do envio', async (req, res) => {
	const onde = await filiais.condicao(req, 'e.FILIAL');
	const linhas = await consultar(`SELECT e.FILIAL filial, COALESCE(NULLIF(TRIM(e.NOME_FANTASIA), ''), e.NOME_REDUZ) nome FROM ${P()}_principal.empresas e WHERE e.SITUACAO = 'A' ${onde} ORDER BY e.FILIAL`);
	const empresas = [];
	for (const l of linhas) {
		const e = await contas.contaEmpresa(l.filial);
		const conta = e && ((e.orcamento && e.orcamento.conta) || (e.nfe && e.nfe.conta));
		empresas.push({ filial: l.filial, nome: l.nome, remetente: conta ? conta.de.address : null });
	}
	res.json({
		empresas, caminho_conta: contas.CAMINHO_EMPRESA, formatos: FORMATOS, frequencias: agenda.FREQUENCIAS, max_destinatarios: MAX_DESTINATARIOS, rotina_ligada: cron.ligado(),
	});
});

/** Dados conferidos para gravar e os avisos sobre quem não vai receber. */
async function validar(req, relatorio, dono) {
	const b = req.body || {};
	const erros = [];
	const d = {
		frequencia: String(b.frequencia || ''), dias_semana: null, dia_mes: null, hora: String(b.hora || ''), formato: String(b.formato || ''), filial: Number(b.filial) || 0,
		assunto: String(b.assunto || '').replace(/\s+/g, ' ').trim() || null, mensagem: String(b.mensagem || '').trim() || null, enviar_vazio: b.enviar_vazio === 'S' ? 'S' : 'N',
	};
	if (!Object.prototype.hasOwnProperty.call(agenda.FREQUENCIAS, d.frequencia)) erros.push('Escolha a frequência.');
	if (d.frequencia === 'SEMANAL') {
		d.dias_semana = agenda.diasDaSemana(b.dias_semana).join(',');
		if (!d.dias_semana) erros.push('Escolha ao menos um dia da semana.');
	}
	if (d.frequencia === 'MENSAL') {
		d.dia_mes = Number(b.dia_mes);
		if (!Number.isInteger(d.dia_mes) || d.dia_mes < 1 || d.dia_mes > 31) erros.push('Escolha o dia do mês.');
	}
	if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(d.hora)) erros.push('Informe a hora do envio.');
	if (!Object.prototype.hasOwnProperty.call(FORMATOS, d.formato)) erros.push('Escolha o formato do arquivo.');
	if (d.assunto && d.assunto.length > 150) erros.push('O assunto deve ter até 150 caracteres.');
	if (d.mensagem && d.mensagem.length > 2000) erros.push('A mensagem deve ter até 2.000 caracteres.');

	const empresaLiberada = d.filial && (await envio.como(dono, (r) => filiais.liberada(r, d.filial)));
	if (!empresaLiberada) erros.push('Escolha a empresa que envia o e-mail.');
	else {
		try { await envio.contaDe(d.filial); } catch (erro) { if (!(erro instanceof envio.Definitivo)) throw erro; erros.push(semHtml(erro.message)); }
	}

	const codigos = [...new Set((Array.isArray(b.destinatarios) ? b.destinatarios : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
	if (!codigos.length) erros.push('Escolha ao menos um destinatário.');
	if (codigos.length > MAX_DESTINATARIOS) erros.push(`O envio aceita até ${MAX_DESTINATARIOS} destinatários.`);
	const pessoas = [];
	for (const codigo of codigos.slice(0, MAX_DESTINATARIOS)) {
		const c = await envio.colaborador(codigo);
		if (!c) erros.push(`O colaborador ${codigo} não existe.`);
		else if (!c.ativo) erros.push(`${semHtml(c.nome)} está inativo ou bloqueado.`);
		else if (c.contador) erros.push(`${semHtml(c.nome)} tem acesso de contador e não recebe relatórios por e-mail.`);
		else if (!contas.EMAIL_VALIDO.test(c.email)) erros.push(`${semHtml(c.nome)} não tem e-mail válido em Cadastros &gt; Colaboradores.`);
		else pessoas.push(c);
	}

	// Período e respostas: o que o relatório pergunta ao abrir fica respondido no agendamento
	const def = relatorio.definicao;
	const respostas = b.respostas && typeof b.respostas === 'object' ? b.respostas : {};
	const rotulos = b.rotulos && typeof b.rotulos === 'object' ? b.rotulos : {};
	const p = def.periodo && def.periodo.perguntar === 'S' ? b.periodo || {} : null;
	const guardado = {
		periodo: p && { tipo: String(p.tipo || ''), ...(p.tipo === 'personalizado' ? { inicio: String(p.inicio || ''), fim: String(p.fim || '') } : {}) },
		valores: definicoes.perguntas(def.filtro).map((c, i) => ({ campo: c.campo, operador: c.operador, valor: respostas[i] ?? null, ...(rotulos[i] && typeof rotulos[i] === 'object' ? { rotulos: rotulos[i] } : {}) })),
		texto: String(b.respostas_texto || '').trim().slice(0, 400),
	};
	const a = { fonte: relatorio.fonte, definicao: def, respostas: guardado };
	erros.push(...(await envio.motivosSemAcesso(a, dono)).map(semHtml));
	if (erros.length) throw new definicoes.ErroRelatorio([...new Set(erros)]);

	const avisos = [];
	for (const c of pessoas) {
		if (c.codigo === dono.codigo) continue;
		const motivos = await envio.motivosSemAcesso(a, c);
		if (motivos.length) avisos.push(`${c.nome}: ${motivos.join(' ')}`);
	}
	return { dados: { ...d, respostas: JSON.stringify(guardado) }, codigos: pessoas.map((c) => c.codigo), avisos };
}

const paraLog = (a) => ({
	quando: a.quando, formato: a.formato, filial: a.filial, destinatarios: a.destinatarios.map((x) => x.nome).join(', '), assunto: a.assunto || '', mensagem: a.mensagem || '', enviar_vazio: a.enviar_vazio, ativo: a.ativo,
	perguntas: [a.respostas.periodo && `${definicoes.PERIODOS[a.respostas.periodo.tipo] || ''}${a.respostas.periodo.inicio ? ` ${a.respostas.periodo.inicio} a ${a.respostas.periodo.fim}` : ''}`, a.respostas.texto].filter(Boolean).join('; '),
});
const registrar = (req, acao, antes, depois) => auditoria.registrar(req, {
	...LOG, registroId: (depois || antes).relatorio_id, acao, antes: antes ? paraLog(antes) : undefined, depois: depois ? paraLog(depois) : undefined, descricao: `Envio agendado ${(depois || antes).id}`,
});

async function gravarDestinatarios(id, codigos, transaction) {
	await db_principal.query(`DELETE FROM ${DEST()} WHERE AGENDAMENTO_ID = :id AND USUARIO_ID NOT IN (:codigos)`, { replacements: { id, codigos }, transaction });
	for (const usuario of codigos) await db_principal.query(`INSERT IGNORE INTO ${DEST()} (AGENDAMENTO_ID, USUARIO_ID) VALUES (:id, :usuario)`, { replacements: { id, usuario }, transaction });
	// Quem saiu da lista não recebe a nova tentativa que estava na fila
	await db_principal.query(`DELETE FROM ${ENVIO()} WHERE AGENDAMENTO_ID = :id AND SITUACAO = 'PENDENTE' AND USUARIO_ID NOT IN (:codigos)`, { replacements: { id, codigos }, transaction });
}

const exigirAtivo = (relatorio) => { if (relatorio.ativo !== 'S') throw new definicoes.ErroRelatorio('O relatório está inativo. Ative-o antes de agendar o envio.'); };

module.exports.create = rota('agendar o envio', async (req, res) => {
	await exigirAgendar(req);
	const relatorio = await interno.lerRelatorio(req, req.params.id);
	exigirAtivo(relatorio);
	const dono = await envio.colaborador(usuarioDe(req));
	if (!dono) throw new Negado('O seu usuário não tem cadastro de colaborador, necessário para agendar envios.');
	const { dados, codigos, avisos } = await validar(req, relatorio, dono);
	const agora = agenda.agora();
	const id = await db_principal.transaction(async (transaction) => {
		const [novo] = await db_principal.query(`INSERT INTO ${AG()} (RELATORIO_ID, USUARIO_ID, FILIAL, FREQUENCIA, DIAS_SEMANA, DIA_MES, HORA, FORMATO, RESPOSTAS, ASSUNTO, MENSAGEM, ENVIAR_VAZIO, PROXIMO_ENVIO, DATA_CADASTRO, DATA_ALTERACAO)
			VALUES (:relatorio, :usuario, :filial, :frequencia, :dias_semana, :dia_mes, :hora, :formato, :respostas, :assunto, :mensagem, :enviar_vazio, :proximo, :agora, :agora)`,
		{ replacements: { ...dados, relatorio: relatorio.id, usuario: dono.codigo, proximo: agenda.proximo(dados, agora), agora }, type: QueryTypes.INSERT, transaction });
		await gravarDestinatarios(novo, codigos, transaction);
		return novo;
	});
	const depois = await ler(req, id);
	await registrar(req, 'I', null, depois);
	res.status(201).json({ message: `Envio agendado: ${depois.quando}.`, id, avisos });
});

module.exports.update = rota('alterar o envio agendado', async (req, res) => {
	await exigirAgendar(req);
	const antes = await ler(req, req.params.agendamento);
	const agora = agenda.agora();
	const b = req.body || {};
	const ativo = b.ativo === undefined ? antes.ativo : b.ativo === 'S' ? 'S' : 'N';
	const soSituacao = Object.keys(b).length === 1 && b.ativo !== undefined;
	let avisos = [];
	let dados = null;
	let codigos = [];
	if (!soSituacao) {
		const dono = await envio.colaborador(antes.usuario_id);
		if (!dono || !dono.ativo) throw new definicoes.ErroRelatorio('Quem agendou este envio está inativo. Exclua-o e agende de novo com o seu usuário.');
		const a = await envio.ler(antes.id);
		({ dados, codigos, avisos } = await validar(req, { fonte: a.fonte, definicao: a.definicao }, dono));
	}
	if (ativo === 'S') {
		const motivo = await envio.impedimento(await envio.ler(antes.id));
		if (motivo) throw new definicoes.ErroRelatorio(`O envio não pode ficar ativo. ${motivo}`);
	}
	const reativou = ativo === 'S' && antes.ativo !== 'S';
	await db_principal.transaction(async (transaction) => {
		if (dados) {
			await db_principal.query(`UPDATE ${AG()} SET FILIAL = :filial, FREQUENCIA = :frequencia, DIAS_SEMANA = :dias_semana, DIA_MES = :dia_mes, HORA = :hora, FORMATO = :formato,
				RESPOSTAS = :respostas, ASSUNTO = :assunto, MENSAGEM = :mensagem, ENVIAR_VAZIO = :enviar_vazio WHERE ID = :id`, { replacements: { ...dados, id: antes.id }, transaction });
			await gravarDestinatarios(antes.id, codigos, transaction);
		}
		await db_principal.query(`UPDATE ${AG()} SET ATIVO = :ativo, PROXIMO_ENVIO = :proximo, DATA_ALTERACAO = :agora${reativou ? ', FALHAS_SEGUIDAS = 0, MOTIVO_SUSPENSAO = NULL' : ''} WHERE ID = :id`,
			{ replacements: { id: antes.id, ativo, agora, proximo: ativo === 'S' ? agenda.proximo(dados || antes, agora) : null }, transaction });
		if (ativo !== 'S') await db_principal.query(`DELETE FROM ${ENVIO()} WHERE AGENDAMENTO_ID = :id AND SITUACAO = 'PENDENTE'`, { replacements: { id: antes.id }, transaction });
	});
	const depois = await ler(req, antes.id);
	await registrar(req, 'A', antes, depois);
	res.json({ message: ativo === 'S' ? `Envio ${reativou ? 'ativado' : 'alterado'}: ${depois.quando}.` : soSituacao ? 'Envio pausado.' : 'Envio alterado. Ele continua pausado.', id: antes.id, avisos });
});

module.exports.delete = rota('excluir o envio agendado', async (req, res) => {
	await exigirAgendar(req);
	const antes = await ler(req, req.params.agendamento);
	await db_principal.query(`DELETE FROM ${AG()} WHERE ID = :id`, { replacements: { id: antes.id } });
	await registrar(req, 'E', antes, null);
	res.json({ message: 'Envio agendado excluído.' });
});

module.exports.enviar = rota('enviar o relatório', async (req, res) => {
	await exigirAgendar(req);
	const a = await ler(req, req.params.agendamento);
	const motivo = await envio.impedimento(await envio.ler(a.id));
	if (motivo) throw new definicoes.ErroRelatorio(`O relatório não pode ser enviado. ${motivo}`);
	const [andamento] = await consultar(`SELECT ID FROM ${ENVIO()} WHERE AGENDAMENTO_ID = :id AND ORIGEM = 'MANUAL' AND SITUACAO IN ('PENDENTE', 'ENVIANDO') AND PROXIMA_TENTATIVA > :limite LIMIT 1`,
		{ id: a.id, limite: agenda.somarMinutos(agenda.agora(), -30) });
	if (andamento) throw new definicoes.ErroRelatorio('Este relatório já está sendo enviado. Acompanhe no histórico.', 409);
	const { previsto, trabalho } = await envio.enviarAgora(a.id);
	trabalho.catch((erro) => console.error('[Meus relatórios] enviar agora:', erro.message));
	res.status(202).json({ message: `Enviando para ${a.destinatarios.length} ${a.destinatarios.length === 1 ? 'pessoa' : 'pessoas'}. O resultado aparece no histórico.`, previsto });
});

module.exports.envios = rota('carregar o histórico dos envios', async (req, res) => {
	const a = await ler(req, req.params.agendamento);
	const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
	const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
	const [{ total }] = await consultar(`SELECT COUNT(*) total FROM ${ENVIO()} WHERE AGENDAMENTO_ID = :id`, { id: a.id });
	const data = await consultar(`SELECT e.ID id, ${nome('e.USUARIO_ID')} nome, DATE_FORMAT(e.PREVISTO, '%Y-%m-%d %H:%i') previsto, e.ORIGEM origem, e.SITUACAO situacao, e.TENTATIVAS tentativas,
		e.LINHAS linhas, e.ERRO erro, DATE_FORMAT(e.DATA_ENVIO, '%Y-%m-%d %H:%i') data_envio, DATE_FORMAT(e.PROXIMA_TENTATIVA, '%H:%i') proxima_tentativa
		FROM ${ENVIO()} e WHERE e.AGENDAMENTO_ID = :id ORDER BY e.PREVISTO DESC, e.ID DESC LIMIT :limit OFFSET :offset`, { id: a.id, limit, offset });
	res.json({ total: Number(total), data });
});
