const PadronizadoService = require('../../services/compras/padronizado');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		
		const padronizados = await PadronizadoService.list(params)
		for(let i = 0; i < padronizados.length; i++){
			padronizados[i].codigo = helper.verificarCodificarPk(padronizados[i].codigo)
		}
		res.json({ "total": padronizados.length, "data": padronizados })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function(req, res) {
	try{
		const padronizado = await PadronizadoService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api })
		if(padronizado != null)
			padronizado.codigo = helper.verificarCodificarPk(padronizado.codigo)
			
		res.json(padronizado)
	}catch(erro){
		console.log(erro)
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const padronizado = await PadronizadoService.create(req.body);
		res.json(padronizado);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let padronizado = await PadronizadoService.update(pReq)
		
		padronizado.codigo = helper.verificarCodificarPk(padronizado.codigo)
		
		res.json(padronizado);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	const list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const padronizado = await PadronizadoService.delete(list_ids);
		res.json(padronizado);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}