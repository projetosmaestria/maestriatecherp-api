const Atividade = require('../../models/parametro/atividade');

module.exports.index = async function (req, res) {
	try{
		const atvidades = await Atividade.findAll();
		res.json({ "total": atvidades.length, "data": atvidades })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function (req, res) {
	try{
		if(req.params.id != undefined && req.params.id != 0)
			res.json(
				await Atividade.findOne({ codigo: req.params.id })
			)
		else
			res.json()
	}catch(erro){
		res.status(500).send({erro})
	}
}