const filiais = require('../../utils/filiais_usuario');
const historico = require('../../services/imobiliaria/box_historico');
const filtrosHistorico = require('./box_historico_filtros');

/*
 * Shopping > Histórico de boxes: só consulta (GET). As regras ficam em services/imobiliaria/box_historico.js. A tela
 * exige 705.01 e a exportação 705.02, conferidas no SAX Web; as linhas seguem as empresas liberadas ao usuário.
 */

function responderErro(res, erro, contexto) {
	if (erro instanceof historico.ErroHistorico) return res.status(422).json({ message: erro.message, ...erro.detalhes });
	console.error(`Histórico de boxes: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /box_historico — listagem. */
module.exports.index = async function (req, res) {
	try {
		res.json(await historico.listar(req.query, { permitido: await filtrosHistorico.permitido(req), liberadas: await filiais.permitidas(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o histórico de boxes');
	}
};

/** GET /box_historico/filtros — catálogo do filtro avançado. */
module.exports.filtros = (req, res) => filtrosHistorico.catalogo(req, res);

/** GET /box_historico/opcoes — empresas liberadas (filtro da listagem). */
module.exports.opcoes = async function (req, res) {
	try {
		res.json({ empresas: await filtrosHistorico.empresasLiberadas(req) });
	} catch (erro) {
		responderErro(res, erro, 'carregar as opções da tela');
	}
};
