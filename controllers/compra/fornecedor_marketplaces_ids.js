const Op = require('sequelize').Op;
const MarketplaceService = require('../../services/compras/fornecedor_marketplaces_ids');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		
		const marketplaces = await MarketplaceService.list(params)
		for(let i = 0; i < marketplaces.data.length; i++){
			marketplaces.data[i].codigo = helper.verificarCodificarPk(marketplaces.data[i].codigo)
		}
		res.json({ "total": marketplaces.count, "data": marketplaces.data })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function(req, res) {
	try{
		const marketplace = await MarketplaceService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api })
		if(marketplace) marketplace.codigo = helper.verificarCodificarPk(marketplace.codigo)
		res.json(marketplace)
	}catch(erro){
		console.log(erro)
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const marketplace = await MarketplaceService.create(req.body);
		res.json(marketplace);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	// try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let marketplace = await MarketplaceService.update(pReq)
		
		marketplace.codigo = helper.verificarCodificarPk(marketplace.codigo)
		
		res.json(marketplace);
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
		const marketplace = await MarketplaceService.delete(list_ids);
		res.json(marketplace);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}