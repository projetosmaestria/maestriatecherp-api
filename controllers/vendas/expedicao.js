const ExpedicaoService = require('../../services/vendas/expedicao');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.userId = req.userId
		
		const expedicoes = await ExpedicaoService.list(params)
		res.json({ "total": expedicoes.length, "data": expedicoes })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function(req, res) {
	try{
		const expedicao = await ExpedicaoService.details({ codigo: helper.verificarDecodificarPk(req.params.id), userId: req.userId})
		res.json(expedicao)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.nf_entregue = async (req, res) => {
	const expedicao = await ExpedicaoService.nf_entregue({ cod_nf: helper.verificarDecodificarPk(req.params.id), userId: req.userId })
	res.json(expedicao)
}