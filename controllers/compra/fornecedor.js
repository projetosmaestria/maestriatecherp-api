const Op = require('sequelize').Op;
const FornecedorService = require('../../services/compras/fornecedor');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.token_api = req.token_api
		
		const fornecedores = await FornecedorService.list(params)
		for(let i = 0; i < fornecedores.data.length; i++){
			fornecedores.data[i].codigo = helper.verificarCodificarPk(fornecedores.data[i].codigo)
		}
		res.json({ "total": fornecedores.count, "data": fornecedores.data })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function(req, res) {
	try{
		const fornecedor = await FornecedorService.details({ codigo: helper.verificarDecodificarPk(req.params.id), token_api: req.token_api })
		if(fornecedor) fornecedor.codigo = helper.verificarCodificarPk(fornecedor.codigo)
		res.json(fornecedor)
	}catch(erro){
		console.log(erro)
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		req.body.codigo = helper.verificarDecodificarPk(req.body.codigo)
		const fornecedor = await FornecedorService.create(req.body);
		res.json(fornecedor);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	// try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let fornecedor = await FornecedorService.update(pReq)
		
		fornecedor.codigo = helper.verificarCodificarPk(fornecedor.codigo)
		
		res.json(fornecedor);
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
		const fornecedor = await FornecedorService.delete(list_ids);
		res.json(fornecedor);
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}