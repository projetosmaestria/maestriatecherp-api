const TipoPedidoService = require('../../services/vendas/tipo_pedido');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		const tipos = await TipoPedidoService.list(params)
		for(let i = 0; i < tipos.length; i++){
			tipos[i].codigo = helper.verificarCodificarPk(tipos[i].codigo)
		}
		res.json({ "total": typeof tipos.total !== 'undefined' ? tipos.total : tipos.length, "data": tipos })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function(req, res) {
	try{
		const tipo = await TipoPedidoService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		if(tipo != null)
			tipo.codigo = helper.verificarCodificarPk(tipo.codigo)
		
		res.json(tipo)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		const tipo = await TipoPedidoService.create(req.body);
		tipo.codigo = helper.verificarCodificarPk(tipo.codigo)
		res.json(tipo);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let tipo = await TipoPedidoService.update(pReq)
		
		tipo.codigo = helper.verificarCodificarPk(tipo.codigo)
		res.json(tipo);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const tipo = await TipoPedidoService.delete(list_ids);
		res.json(tipo);
	}catch(erro){
		res.status(500).send(erro)
	}
}