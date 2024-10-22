const RegiaoService = require('../../services/geral/regiao');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		const regioes = await RegiaoService.list(params)
		
		res.json({ "total": regioes.total, "data": regioes.data })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function (req, res) {
	try{
		res.json(
			await RegiaoService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		);
	}catch(erro){
		res.status(500).send({erro})
	}
}
