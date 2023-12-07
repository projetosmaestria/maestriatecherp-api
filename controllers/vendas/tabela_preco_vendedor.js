const TabelaPrecoVendedorService = require('../../services/vendas/tabela_preco_vendedor');

module.exports.index = async function (req, res) {
	try {
		let params = req.query
		const tabelas = await TabelaPrecoVendedorService.list(params)

		res.json({ "total": tabelas.tabelas.length, "data": tabelas })
	} catch (erro) {
		res.status(500).send({ erro })
	}
}