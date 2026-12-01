const PermissoesArvoreService = require('../../services/vendas/permissoes_arvore');

module.exports.index = async function (req, res) {
	try {
		const arvore = await PermissoesArvoreService.list();
		res.json(arvore);
	} catch (erro) {
		console.error('Erro ao montar árvore de permissões:', erro);
		res.status(500).send({ erro: erro.message || erro });
	}
}
