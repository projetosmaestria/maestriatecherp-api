const Op = require('sequelize').Op;
const PedidoService = require('../../services/vendas/pedidos');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		const pedidos = await PedidoService.list(params)
		for(let i = 0; i < pedidos.length; i++){
			pedidos[i].codigo = helper.verificarCodificarPk(pedidos[i].codigo)
			pedidos[i].cliente_id = helper.verificarCodificarPk(pedidos[i].cliente_id)
			pedidos[i].cliente.codigo = helper.verificarCodificarPk(pedidos[i].cliente.codigo)
			pedidos[i].vendedor = helper.verificarCodificarPk(pedidos[i].vendedor)
		}
		res.json({ "total": pedidos.length, "data": pedidos })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function(req, res) {
	try{
		const pedido = await PedidoService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		pedido.codigo = helper.verificarCodificarPk(pedido.codigo)
		pedido.cliente_id = helper.verificarCodificarPk(pedido.cliente_id)
		pedido.cliente.codigo = helper.verificarCodificarPk(pedido.cliente.codigo)
		for(let i = 0; i < pedido.produtos.length; i++){
			pedido.produtos[i].codigo = helper.verificarCodificarPk(pedido.produtos[i].codigo)
		}

		res.json(pedido)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		req.body.filial = helper.verificarDecodificarPk(req.body.filial)
		req.body.cliente = helper.verificarDecodificarPk(req.body.cliente)
		req.body.vendedor = helper.verificarDecodificarPk(req.body.vendedor)
		req.body.tabela = helper.verificarDecodificarPk(req.body.tabela)
		req.body.setor = helper.verificarDecodificarPk(req.body.setor)
		//req.body.lig_id_usuario = helper.verificarDecodificarPk(req.body.lig_id_usuario)

		for(let i = 0; i < req.body.produtos.length; i++){
			req.body.produtos[i].produto = helper.verificarDecodificarPk(req.body.produtos[i].produto)
		}

		const pedido = await PedidoService.create(req.body);
		
		pedido.codigo = helper.verificarCodificarPk(pedido.codigo)
		pedido.cliente.codigo = helper.verificarCodificarPk(pedido.cliente.codigo)
		pedido.lig_id_usuario = helper.verificarCodificarPk(pedido.lig_id_usuario)
		
		for(let i = 0; i < pedido.produtos.length; i++){
			pedido.produtos[i].codigo = helper.verificarCodificarPk(pedido.produtos[i].codigo)
		}
		res.json(pedido);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try{
		const pReq = req.body;
		pReq.codigo = helper.verificarDecodificarPk(pReq.codigo)

		let pedido = await PedidoService.update(pReq)
		
		pedido.codigo = helper.verificarCodificarPk(pedido.codigo)
		pedido.cliente_id = helper.verificarCodificarPk(pedido.cliente_id)
		pedido.cliente.codigo = helper.verificarCodificarPk(pedido.cliente.codigo)
		if(pedido.produtos != undefined){
			for(let i = 0; i < pedido.produtos.length; i++){
				pedido.produtos[i].codigo = helper.verificarCodificarPk(pedido.produtos[i].codigo)
			}
		}
		
		res.json(pedido);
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
		const pedido = await PedidoService.delete(list_ids);
		res.json(pedido);
	}catch(erro){
		res.status(500).send(erro)
	}
}