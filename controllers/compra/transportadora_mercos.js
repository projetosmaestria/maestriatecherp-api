const Op = require('sequelize').Op;
const TransportadoraMercosService = require('../../services/compras/transportadora_mercos');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	// try{
		let params = req.query
		params.token_api = req.token_api
		
		const transportadoras = await TransportadoraMercosService.list(params)
		
		res.json(transportadoras)
	// }catch(erro){
	// 	console.log(erro)
	// 	res.status(500).send(erro)
	// }
}

module.exports.read = async function(req, res) {
	// try{
		const transportadora = await TransportadoraMercosService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api })
		if(transportadora) transportadora.codigo = helper.verificarCodificarPk(transportadora.codigo)
		res.json(transportadora)
	// }catch(erro){
	// 	console.log(erro)
	// 	res.status(500).send({erro})
	// }
}

module.exports.create = async function(req, res) {
	// try{
		//req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const transportadora = await TransportadoraMercosService.create(req.body);
		res.json(transportadora);
	// }catch(erro){
	// 	console.log(erro)
	// 	res.status(500).send(erro)
	// }
}

module.exports.update = async function(req, res) {
	// try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let transportadora = await TransportadoraMercosService.update(pReq)
		
		transportadora.codigo = helper.verificarCodificarPk(transportadora.codigo)
		
		res.json(transportadora);
	// }catch(erro){
	// 	res.status(500).send(erro)
	// }
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	const list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const transportadora = await TransportadoraMercosService.delete(list_ids);
		res.json(transportadora);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}