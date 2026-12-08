const receitas = require('../../services/contabil/plano_contabil_receita');
const filtrosReceita = require('./plano_contabil_receita_filtros');

/*
 * Contábil e Escrita > Plano contábil Receita Federal: só a parte HTTP. As regras ficam em
 * services/contabil/plano_contabil_receita.js. A tela é só de consulta (como no desktop): o catálogo da Receita não é
 * alterado pelo usuário; o vínculo é a conta da Receita escolhida no cadastro do plano financeiro (064.03, conferida
 * em controllers/financeiro/plano_financeiro.js).
 *
 * Permissões como no desktop: 064 - Plano financeiro (.01 abre a tela, .04 exportação, no front). A consulta (GET) não
 * é barrada aqui: a lista também é a busca da conta da Receita no cadastro do plano financeiro.
 */

const STATUS_DO_ERRO = { invalido: 422, nao_encontrado: 404 };

function responderErro(res, erro, contexto) {
	if (erro instanceof receitas.ErroReceita) {
		return res.status(STATUS_DO_ERRO[erro.tipo] || 422).json({ message: erro.message, ...erro.detalhes });
	}
	console.error(`Plano contábil Receita Federal: erro ao ${contexto}:`, erro);
	return res.status(500).json({ message: `Erro ao ${contexto}.` });
}

/** GET /plano_contabil_receita — listagem (texto, tipo, natureza, ligada, ids, avancado, somente_total, colunas, ordem, offset, limit). */
module.exports.index = async function (req, res) {
	try {
		res.json(await receitas.listar(req, req.query, { permitido: await filtrosReceita.permitido(req) }));
	} catch (erro) {
		responderErro(res, erro, 'carregar o plano contábil da Receita Federal');
	}
};

/** GET /plano_contabil_receita/filtros — catálogo do filtro avançado da listagem. */
module.exports.filtros = (req, res) => filtrosReceita.catalogo(req, res);

/** GET /plano_contabil_receita/:id e /:id/resumo — a conta, o caminho, as subcontas e o plano financeiro ligado. */
module.exports.read = async function (req, res) {
	try {
		res.json(await receitas.ler(req, receitas.idReal(req.params.id)));
	} catch (erro) {
		responderErro(res, erro, 'carregar a conta da Receita Federal');
	}
};
