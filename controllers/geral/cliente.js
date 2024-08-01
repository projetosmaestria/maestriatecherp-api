const ClienteService = require('../../services/geral/cliente');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	try{
		let params = req.query
		params.user = {
			id: req.userId,
			supervisor: req.supervisor,
			operacoes: req.operacoes,
		}

		const clientes = await ClienteService.list(params)

		for(let i = 0; i < clientes.length; i++){
			clientes[i].codigo = helper.verificarCodificarPk(clientes[i].codigo)
			clientes[i].vendedor_id = helper.verificarCodificarPk(clientes[i].vendedor_id)
		}

		res.json({ "total": clientes.total, "data": clientes })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function (req, res) {
	try{
		const cliente = await ClienteService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		if(cliente != null){
			cliente.codigo = helper.verificarCodificarPk(cliente.codigo)
			cliente.vendedor_id = helper.verificarCodificarPk(cliente.vendedor_id)
			if(cliente.vendedor != null)
				cliente.vendedor.codigo = helper.verificarCodificarPk(cliente.vendedor.codigo)
		}
		res.json(cliente)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function (req, res) {
	try{
		req.body.vendedor_id = helper.verificarDecodificarPk(req.body.vendedor_id)

		const cliente = await ClienteService.create(req.body);
		
		cliente.codigo = helper.verificarCodificarPk(cliente.codigo)
		cliente.vendedor.codigo = helper.verificarCodificarPk(cliente.vendedor.codigo)
		cliente.vendedor_id = helper.verificarCodificarPk(cliente.vendedor_id)
		
		res.json(cliente);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.update = async function (req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let cliente = await ClienteService.update(pReq)
		
		cliente.codigo = helper.verificarCodificarPk(cliente.codigo)
		cliente.vendedor.codigo = helper.verificarCodificarPk(cliente.vendedor.codigo)
		cliente.vendedor_id = helper.verificarCodificarPk(cliente.vendedor_id)
		
		res.json(cliente);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	try{
		const cliente = await ClienteService.delete(list_ids);
		res.json(cliente);
	}catch(erro){
		res.status(500).send(erro)
	}
}