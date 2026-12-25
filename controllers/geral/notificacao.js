const { QueryTypes } = require('sequelize');
const xlog = require('../../databases/sq_xlog');
const notificacao = require('../../utils/notificacao');

/*
 * Notificações do usuário logado (sino da barra superior do SAX Web) — ver utils/notificacao.js.
 * Cada usuário só vê e altera as próprias: as consultas sempre filtram por USUARIO_ID = req.userId.
 *
 *   GET  /notificacao               últimas notificações + quantidade não lida
 *   GET  /notificacao/:id           uma notificação (com o arquivo, para o download pelo SAX Web)
 *   POST /notificacao               cria para o próprio usuário (ex.: relatório em segundo plano)
 *   PUT  /notificacao/:id           conclui/atualiza (situação, título, texto, arquivo gerado)
 *   PUT  /notificacao/:id/lida      marca como lida (os mesmos campos da bandeja do desktop)
 *   PUT  /notificacao/lidas         marca todas como lidas
 *
 * O sino mostra os avisos do SAX Web ainda não lidos e todos os avisos (inclusive os do desktop)
 * dos últimos 30 dias. Arquivos gerados ficam disponíveis por 2 dias (EXPIRA_EM); o SAX Web apaga
 * os arquivos vencidos.
 */

const DIAS_AVISOS = 30;
const HORAS_ARQUIVO = 48;
// Tarefa em segundo plano que não terminou nesse prazo foi interrompida (servidor reiniciado, erro fatal)
const HORAS_PROCESSAMENTO = 3;
const ARQUIVO = /^[a-f0-9]{32}\.(pdf|xlsx|csv|zip)$/;

// As colunas do SAX Web (TIPO, SITUACAO...) são criadas na primeira vez que a empresa é aberta (utils/notificacao.js)
const consultar = async (sql, replacements) => {
	await notificacao.garantirEstrutura();
	return xlog.query(sql, { replacements, type: QueryTypes.SELECT });
};
const executar = async (sql, replacements) => {
	await notificacao.garantirEstrutura();
	return xlog.query(sql, { replacements, type: QueryTypes.UPDATE });
};

const CAMPOS = `ID id, TIPO tipo, TITULO titulo, HISTORICO mensagem, LINK link, SITUACAO situacao, NOME_ARQUIVO nome_arquivo,
	ARQUIVO <> '' tem_arquivo, (EXPIRA_EM IS NOT NULL AND EXPIRA_EM < :agora) expirado, DATE_FORMAT(EXPIRA_EM, '%Y-%m-%d %H:%i') expira_em,
	REGISTRO_TABELA registro_tabela, REGISTRO_ID registro_id, DATE_FORMAT(TIMESTAMP(DATA_AVISO, HORA_AVISO), '%Y-%m-%d %H:%i:%s') data,
	VISUALIZADO_USUARIO = 'S' lida`;

const VISIVEIS = `USUARIO_ID = :usuario AND (DATA_AVISO >= :desde OR (TIPO <> '' AND VISUALIZADO_USUARIO = 'N'))`;
// Datas calculadas na API (hora local, como o desktop grava), nunca pelo NOW() do MySQL, que pode estar em UTC
const datas = () => ({ agora: notificacao.agora().dataHora, desde: notificacao.agora(-24 * DIAS_AVISOS).data });

function formatar(n) {
	return { ...n, tem_arquivo: !!Number(n.tem_arquivo), expirado: !!Number(n.expirado), lida: !!Number(n.lida), titulo: n.titulo || 'Aviso do sistema' };
}

async function daPessoa(req, res) {
	const id = Number(req.params.id) || 0;
	const [n] = await consultar(`SELECT ${CAMPOS}, ARQUIVO arquivo, PARAMETROS parametros FROM avisoslog WHERE ID = :id AND USUARIO_ID = :usuario`, { id, usuario: req.userId, ...datas() });
	if (!n) { res.status(404).json({ message: 'Notificação não encontrada.' }); return null; }
	return n;
}

const erro = (res, e) => { console.log(e); res.status(500).json({ message: 'Não foi possível consultar as notificações agora.' }); };

module.exports.index = async function (req, res) {
	try {
		const usuario = req.userId;
		await executar(`UPDATE avisoslog SET SITUACAO = 'E', VISUALIZADO_USUARIO = 'N',
				HISTORICO = 'A geração foi interrompida antes de terminar. Gere novamente.'
			WHERE USUARIO_ID = :usuario AND SITUACAO = 'P' AND TIMESTAMP(DATA_AVISO, HORA_AVISO) < :limite`, { usuario, limite: notificacao.agora(-HORAS_PROCESSAMENTO).dataHora });
		const limite = Math.min(Math.max(parseInt(req.query.limit, 10) || 30, 1), 100);
		const [lista, [{ nao_lidas }]] = await Promise.all([
			consultar(`SELECT ${CAMPOS} FROM avisoslog WHERE ${VISIVEIS} ORDER BY ID DESC LIMIT ${limite}`, { usuario, ...datas() }),
			consultar(`SELECT COUNT(*) nao_lidas FROM avisoslog WHERE ${VISIVEIS} AND VISUALIZADO_USUARIO = 'N'`, { usuario, ...datas() }),
		]);
		res.json({ nao_lidas: Number(nao_lidas) || 0, data: lista.map(formatar) });
	} catch (e) { erro(res, e); }
};

module.exports.read = async function (req, res) {
	try {
		const n = await daPessoa(req, res);
		if (!n) return;
		let parametros = null;
		try { parametros = n.parametros ? JSON.parse(n.parametros) : null; } catch (e) { parametros = null; }
		res.json({ ...formatar(n), arquivo: n.arquivo, parametros });
	} catch (e) { erro(res, e); }
};

module.exports.create = async function (req, res) {
	try {
		const b = req.body || {};
		const id = await notificacao.criar(req.userId, {
			tipo: b.tipo, titulo: b.titulo, mensagem: b.mensagem, link: b.link, situacao: b.situacao,
			registroTabela: b.registro_tabela, registroId: b.registro_id, parametros: b.parametros,
		});
		res.status(201).json({ id });
	} catch (e) { erro(res, e); }
};

module.exports.update = async function (req, res) {
	try {
		const n = await daPessoa(req, res);
		if (!n) return;
		const b = req.body || {};
		const campos = [];
		const valores = { id: n.id };
		if (['P', 'C', 'E'].includes(b.situacao)) {
			campos.push('SITUACAO = :situacao', "VISUALIZADO_USUARIO = 'N'", "USUARIO_ALERTADO = 'N'");
			valores.situacao = b.situacao;
		}
		if (b.titulo !== undefined) { campos.push('TITULO = :titulo'); valores.titulo = notificacao.texto(b.titulo, 150); }
		if (b.mensagem !== undefined) { campos.push('HISTORICO = :mensagem'); valores.mensagem = notificacao.texto(b.mensagem, 5000); }
		if (b.link !== undefined) { campos.push('LINK = :link'); valores.link = notificacao.linkValido(b.link); }
		if (b.arquivo !== undefined) {
			if (b.arquivo !== '' && !ARQUIVO.test(String(b.arquivo))) return res.status(422).json({ message: 'Nome de arquivo inválido.' });
			campos.push('ARQUIVO = :arquivo', 'NOME_ARQUIVO = :nome', b.arquivo ? 'EXPIRA_EM = :expira' : 'EXPIRA_EM = NULL');
			valores.expira = notificacao.agora(HORAS_ARQUIVO).dataHora;
			valores.arquivo = b.arquivo;
			valores.nome = notificacao.texto(String(b.nome_arquivo || '').replace(/[^\p{L}\p{N} ._-]/gu, ''), 150);
		}
		if (!campos.length) return res.status(422).json({ message: 'Nada a alterar.' });
		await executar(`UPDATE avisoslog SET ${campos.join(', ')} WHERE ID = :id`, valores);
		res.json({ id: n.id });
	} catch (e) { erro(res, e); }
};

module.exports.lida = async function (req, res) {
	try {
		const n = await daPessoa(req, res);
		if (!n) return;
		const { data, hora } = notificacao.agora();
		await executar(`UPDATE avisoslog SET VISUALIZADO_USUARIO = 'S', USUARIO_ALERTADO = 'S', DATA_VISUALIZADO = :data, HORA_VISUALIZADO = :hora
			WHERE ID = :id AND VISUALIZADO_USUARIO = 'N'`, { id: n.id, data, hora });
		res.json({ id: n.id });
	} catch (e) { erro(res, e); }
};

module.exports.todasLidas = async function (req, res) {
	try {
		const { data, hora } = notificacao.agora();
		// Processamentos em andamento continuam não lidos: o aviso de conclusão ainda vai chegar
		await executar(`UPDATE avisoslog SET VISUALIZADO_USUARIO = 'S', USUARIO_ALERTADO = 'S', DATA_VISUALIZADO = :data, HORA_VISUALIZADO = :hora
			WHERE ${VISIVEIS} AND VISUALIZADO_USUARIO = 'N' AND SITUACAO <> 'P'`, { usuario: req.userId, data, hora, ...datas() });
		res.json({ ok: true });
	} catch (e) { erro(res, e); }
};
