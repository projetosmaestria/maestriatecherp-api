const { QueryTypes } = require('sequelize');
const xlog = require('../databases/sq_xlog');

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

module.exports = { criar, linkValido, texto, agora };
