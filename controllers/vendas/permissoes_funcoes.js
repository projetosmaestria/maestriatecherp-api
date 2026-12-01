const PermissoesFuncoesService = require('../../services/vendas/permissoes_funcoes');

module.exports.index = async function (req, res) {
	try {
		const permissoes_funcoes = await PermissoesFuncoesService.list(req.query);
		res.json({ "total": permissoes_funcoes.total, "data": permissoes_funcoes.data });
	} catch (erro) {
		res.status(500).send({ erro });
	}
}
