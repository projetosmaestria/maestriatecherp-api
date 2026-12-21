const { QueryTypes } = require('sequelize');
const xlog = require('../databases/sq_xlog');
const bancoEmpresa = require('./banco_empresa');

/*
 * Notificações do usuário (sino da barra superior do SAX Web), gravadas na tabela de avisos do
 * desktop (${DB_PREFIX}_xlog.avisoslog, ampliada por scripts_banco/script_notificacoes.sql). O texto vai em
 * HISTORICO, que o programa de bandeja do desktop (SAXTryIcon) também mostra.
 *
 * Qualquer módulo da API pode avisar um usuário:
 *
 *   await notificacao.criar(usuarioId, {
 *       tipo: 'PEDIDO', titulo: 'Pedido 123 liberado', mensagem: 'O pedido 123 foi liberado pelo financeiro.',
 *       link: 'sales/orders/view/123', registroTabela: 'cad_orca', registroId: 123,
 *   })
 *
 * Situação: P = em processamento (ex.: relatório em segundo plano), C = concluída, E = erro.
 */

/*
 * Estrutura: muitas bases ainda não receberam o script_notificacoes.sql e o sino falhava com
 * "Unknown column 'SITUACAO'". Na primeira vez que cada empresa é aberta, a API cria a tabela se faltar e
 * acrescenta só as colunas e o índice que faltam (o mesmo do script; colunas com valor padrão, sem impacto
 * no desktop). Quem lê ou grava as colunas novas espera com `await notificacao.garantirEstrutura()`.
 */
const COLUNAS = [
	['TIPO', "VARCHAR(30) NOT NULL DEFAULT '' COMMENT 'Vazio = aviso do desktop; RELATORIO, ... = MaestriaTech'"],
	['TITULO', "VARCHAR(150) NOT NULL DEFAULT '' COMMENT 'Título no sino (o texto fica em HISTORICO)'"],
	['LINK', "VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Tela do MaestriaTech aberta ao clicar (caminho relativo)'"],
	['ARQUIVO', "VARCHAR(255) NOT NULL DEFAULT '' COMMENT 'Arquivo gerado para baixar (nome no servidor do MaestriaTech)'"],
	['NOME_ARQUIVO', "VARCHAR(150) NOT NULL DEFAULT '' COMMENT 'Nome do arquivo ao baixar'"],
	['REGISTRO_TABELA', "VARCHAR(64) NOT NULL DEFAULT '' COMMENT 'Tabela do registro de origem'"],
	['REGISTRO_ID', "VARCHAR(50) NOT NULL DEFAULT '' COMMENT 'Código do registro de origem'"],
	['SITUACAO', "CHAR(1) NOT NULL DEFAULT 'C' COMMENT 'P = em processamento, C = concluída, E = erro'"],
	['PARAMETROS', "MEDIUMTEXT NULL COMMENT 'JSON com os parâmetros da tarefa em segundo plano'"],
	['EXPIRA_EM', "DATETIME NULL DEFAULT NULL COMMENT 'Quando o arquivo é apagado'"],
];

async function ajustarEstrutura() {
	await xlog.query(`CREATE TABLE IF NOT EXISTS avisoslog (
		ID int(10) NOT NULL AUTO_INCREMENT,
		USUARIO_ID int(10) NOT NULL DEFAULT '0',
		DATA_AVISO date NOT NULL DEFAULT '0000-00-00',
		HORA_AVISO time NOT NULL DEFAULT '00:00:00',
		HISTORICO text,
		USUARIO_ALERTADO enum('S','N') DEFAULT 'N',
		VISUALIZADO_USUARIO enum('S','N') DEFAULT 'N',
		DATA_VISUALIZADO date NOT NULL DEFAULT '0000-00-00',
		HORA_VISUALIZADO time NOT NULL DEFAULT '00:00:00',
		PRIMARY KEY (ID) USING BTREE,
		KEY DATA_AVISO (DATA_AVISO) USING BTREE,
		KEY VISUALIZADO_USUARIO (VISUALIZADO_USUARIO) USING BTREE
	) ENGINE=InnoDB DEFAULT CHARSET=latin1 COMMENT='Log do Sistema'`);
	const existentes = new Set((await xlog.query(
		`SELECT COLUMN_NAME nome FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'avisoslog'`,
		{ type: QueryTypes.SELECT },
	)).map((c) => String(c.nome).toUpperCase()));
	const faltam = COLUNAS.filter(([nome]) => !existentes.has(nome));
	if (faltam.length) {
		await xlog.query(`ALTER TABLE avisoslog ${faltam.map(([nome, def]) => `ADD COLUMN ${nome} ${def}`).join(', ')}`);
		console.log(`[NOTIFICACAO] avisoslog: colunas criadas (${faltam.map(([nome]) => nome).join(', ')})`);
	}
	const [indice] = await xlog.query(
		`SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'avisoslog' AND INDEX_NAME = 'IDX_AVISOSLOG_USUARIO' LIMIT 1`,
		{ type: QueryTypes.SELECT },
	);
	if (!indice) await xlog.query('ALTER TABLE avisoslog ADD KEY IDX_AVISOSLOG_USUARIO (USUARIO_ID, VISUALIZADO_USUARIO, DATA_AVISO)');
}

// Uma vez por empresa; se falhar, tenta de novo na próxima chamada
const estrutura = bancoEmpresa.porEmpresa(() => ({ pronta: null }));
function garantirEstrutura() {
	const e = estrutura();
	if (!e.pronta) {
		e.pronta = ajustarEstrutura().catch((erro) => {
			e.pronta = null;
			console.error('[NOTIFICACAO] Erro ao ajustar a tabela avisoslog:', erro.message);
			throw erro;
		});
	}
	return e.pronta;
}
require('../databases/fachada').aoAbrirEmpresa(() => garantirEstrutura().catch(() => {}));

const TIPO = /^[A-Z][A-Z0-9_]{0,29}$/;
// Caminho de tela do SAX Web, relativo à base (nunca endereço externo)
const LINK = /^[a-z0-9_\-/?=&.%]{0,255}$/i;

// Hora local da API, como o desktop grava DATA_AVISO/HORA_AVISO (o MySQL pode estar em outro fuso)
function agora(deslocamentoHoras = 0) {
	const d = new Date(Date.now() + deslocamentoHoras * 3600000);
	const p = (n) => String(n).padStart(2, '0');
	const data = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
	const hora = `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
	return { data, hora, dataHora: `${data} ${hora}` };
}

const texto = (v, max) => String(v === null || v === undefined ? '' : v).trim().slice(0, max);
const linkValido = (v) => {
	const l = texto(v, 255).replace(/^\/+/, '');
	return LINK.test(l) && !l.includes('//') && !l.includes('..') ? l : '';
};

/** Cria a notificação e devolve o código. */
async function criar(usuarioId, dados = {}) {
	const usuario = Number(usuarioId) || 0;
	if (!usuario) throw new Error('Usuário da notificação não informado.');
	const tipo = TIPO.test(String(dados.tipo || '')) ? dados.tipo : 'AVISO';
	await garantirEstrutura();
	const { data, hora } = agora();
	const [id] = await xlog.query(
		`INSERT INTO avisoslog (USUARIO_ID, DATA_AVISO, HORA_AVISO, HISTORICO, TIPO, TITULO, LINK, REGISTRO_TABELA, REGISTRO_ID, SITUACAO, PARAMETROS)
		 VALUES (:usuario, :data, :hora, :mensagem, :tipo, :titulo, :link, :tabela, :registro, :situacao, :parametros)`,
		{
			replacements: {
				usuario, data, hora, tipo,
				mensagem: texto(dados.mensagem || dados.titulo, 5000),
				titulo: texto(dados.titulo, 150),
				link: linkValido(dados.link),
				tabela: texto(dados.registroTabela, 64),
				registro: texto(dados.registroId, 50),
				situacao: ['P', 'C', 'E'].includes(dados.situacao) ? dados.situacao : 'C',
				parametros: dados.parametros === undefined ? null : JSON.stringify(dados.parametros),
			},
			type: QueryTypes.INSERT,
		},
	);
	return id;
}

/**
 * Conclui a notificação de uma rotina em segundo plano (situação C = concluída ou E = erro), com o título e o texto
 * finais; volta a aparecer como não lida no sino.
 */
async function concluir(id, { situacao = 'C', titulo, mensagem, parametros }) {
	await xlog.query(
		`UPDATE avisoslog SET SITUACAO = :situacao, TITULO = :titulo, HISTORICO = :mensagem, VISUALIZADO_USUARIO = 'N', USUARIO_ALERTADO = 'N'
		 ${parametros === undefined ? '' : ', PARAMETROS = :parametros'} WHERE ID = :id`,
		{
			replacements: {
				id: Number(id) || 0, situacao: situacao === 'E' ? 'E' : 'C', titulo: texto(titulo, 150), mensagem: texto(mensagem || titulo, 5000),
				parametros: parametros === undefined ? null : JSON.stringify(parametros),
			},
		},
	);
}

/**
 * Progresso de uma rotina em segundo plano ainda em processamento (situação P): regrava os parâmetros (JSON) e, se
 * informada, a mensagem, sem marcar como não lida (ex.: faturamento da ordem de faturamento, nota a nota).
 */
async function atualizar(id, { parametros, mensagem }) {
	await xlog.query(
		`UPDATE avisoslog SET PARAMETROS = :parametros${mensagem ? ', HISTORICO = :mensagem' : ''} WHERE ID = :id AND SITUACAO = 'P'`,
		{ replacements: { id: Number(id) || 0, parametros: JSON.stringify(parametros ?? null), mensagem: texto(mensagem, 5000) } },
	);
}

module.exports = { criar, concluir, atualizar, linkValido, texto, agora, garantirEstrutura };
