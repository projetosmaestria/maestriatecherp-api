const Op = require('sequelize').Op;
const PedidoService = require('../../services/vendas/pedidos');
const helper = require('../../utils/helper.util');

function CodificaCampos(pedido){
	if(!['', undefined].includes(pedido.codigo)) pedido.codigo = helper.verificarCodificarPk(pedido.codigo)
	if(!['', undefined].includes(pedido.cliente_id)) pedido.cliente_id = helper.verificarCodificarPk(pedido.cliente_id)
	if(!['', undefined].includes(pedido.cliente)) pedido.cliente.codigo = helper.verificarCodificarPk(pedido.cliente.codigo)
	if(!['', undefined].includes(pedido.tabela_id)) pedido.tabela_id = helper.verificarCodificarPk(pedido.tabela_id)
	if(!['', undefined].includes(pedido.tabela)) pedido.tabela.codigo = helper.verificarCodificarPk(pedido.tabela.codigo)
	if(!['', undefined].includes(pedido.filial_id)) pedido.filial_id = helper.verificarCodificarPk(pedido.filial_id)
	if(!['', undefined].includes(pedido.filial)) pedido.filial.codigo = helper.verificarCodificarPk(pedido.filial.codigo)
	if(!['', undefined].includes(pedido.vendedor_id)) pedido.vendedor_id = helper.verificarCodificarPk(pedido.vendedor_id)
	if(!['', undefined].includes(pedido.vendedor)) pedido.vendedor.codigo = helper.verificarCodificarPk(pedido.vendedor.codigo)
	if(!['', undefined].includes(pedido.forma_pagamento)) pedido.forma_pagamento = helper.verificarCodificarPk(pedido.forma_pagamento)
	if(!['', undefined].includes(pedido.setor_id)) pedido.setor_id = helper.verificarCodificarPk(pedido.setor_id)
	if(!['', undefined].includes(pedido.setor)) pedido.setor.codigo = helper.verificarCodificarPk(pedido.setor.codigo)

	if(!['', undefined].includes(pedido.centro_custo_id)) pedido.centro_custo_id = helper.verificarCodificarPk(pedido.centro_custo_id)
	//pedido.centro_custo.codigo = helper.verificarCodificarPk(pedido.centro_custo.codigo)
	if(!['', undefined].includes(pedido.tipo_pedido_id)) pedido.tipo_pedido_id = helper.verificarCodificarPk(pedido.tipo_pedido_id)
	//pedido.tipo_pedido.codigo = helper.verificarCodificarPk(pedido.tipo_pedido.codigo)
	
	if(pedido.produtos != undefined){
		for(let i = 0; i < pedido.produtos.length; i++){
			pedido.produtos[i].codigo = helper.verificarCodificarPk(pedido.produtos[i].codigo)
		}
	}

	return pedido
}

function DecodificaCampos(pedido){
	if(!['', undefined].includes(pedido.codigo)) pedido.codigo = helper.verificarDecodificarPk(pedido.codigo)
	if(!['', undefined].includes(pedido.cliente_id)) pedido.cliente_id = helper.verificarDecodificarPk(pedido.cliente_id)
	if(!['', undefined].includes(pedido.tabela_id)) pedido.tabela_id = helper.verificarDecodificarPk(pedido.tabela_id)
	if(!['', undefined].includes(pedido.filial_id)) pedido.filial_id = helper.verificarDecodificarPk(pedido.filial_id)
	if(!['', undefined].includes(pedido.vendedor_id)) pedido.vendedor_id = helper.verificarDecodificarPk(pedido.vendedor_id)
	if(!['', undefined].includes(pedido.forma_pagamento_id)) pedido.forma_pagamento_id = helper.verificarDecodificarPk(pedido.forma_pagamento_id)
	if(!['', undefined].includes(pedido.setor_id)) pedido.setor_id = helper.verificarDecodificarPk(pedido.setor_id)
	if(!['', undefined].includes(pedido.centro_custo_id)) pedido.centro_custo_id = helper.verificarDecodificarPk(pedido.centro_custo_id)
	if(!['', undefined].includes(pedido.tipo_pedido_id)) pedido.tipo_pedido_id = helper.verificarDecodificarPk(pedido.tipo_pedido_id)

	if(pedido.produtos != undefined){
		for(let i = 0; i < pedido.produtos.length; i++){
			pedido.produtos[i].produto = helper.verificarDecodificarPk(pedido.produtos[i].produto)
		}
	}

	return pedido
}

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
		let pedido = await PedidoService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		
		pedido = CodificaCampos(pedido)

		res.json(pedido)
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.create = async function(req, res) {
	try{
		DecodificaCampos(pedido)
		//req.body.lig_id_usuario = helper.verificarDecodificarPk(req.body.lig_id_usuario)

		const pedido = await PedidoService.create(req.body);
		
		pedido = CodificaCampos(pedido)

		res.json(pedido);
	}catch(erro){
		res.status(500).send(erro)
	}
}

module.exports.update = async function(req, res) {
	try{
		let pReq = DecodificaCampos(req.body)

		let pedido = await PedidoService.update(pReq)
		
		pedido = CodificaCampos(pedido)
		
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