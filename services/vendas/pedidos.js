const Op = require('sequelize').Op;
const Pedido = require('../../models/vendas/pedido');
const PedidoItem = require('../../models/vendas/pedido_item');
const Cliente = require('../../models/geral/cliente')
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, id_interna: { [Op.like]: `%${params.texto}%` }, cod_externo: { [Op.like]: `%${params.texto}%` } } });
	}
	
    let pedidos = await Pedido.findAll(helper.criaCondicaoLista(params, where));
	
	let lista_pedidos = []
	for(let i = 0; i < pedidos.length; i++){
		lista_pedidos.push(pedidos[i].dataValues)
	}

	return lista_pedidos
}

module.exports.details = async function(params) {
	let pedido = await Pedido.findOne({ where: { codigo: params.codigo }/*, include: PedidoItem, subQuery: true */});
	pedido = pedido.dataValues
    const pedidoItens = await PedidoItem.findAll({ where: {orcamento: pedido.codigo}})
    
    if(pedidoItens != null){
        pedido.produtos = []
        for(let i = 0; i < pedidoItens.length; i++){
            pedido.produtos.push(pedidoItens[i].dataValues)
        }
    }

    const cliente = await Cliente.findOne({ where: {codigo: pedido.cliente}})
    if(cliente != null){
        pedido.cliente = cliente.dataValues
    }
    
	return pedido
}

module.exports.create = async function(pedido) {
	try{
		let erro = []
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		let hora = datetime[1].split('.')[0];
		
		pedido.cliente = helper.verificarDecodificarPk(pedido.cliente)
		pedido.data_cadastro = data
		pedido.hora_cadastro = hora
		if(pedido.data_cancelamento == null){ pedido.data_cancelamento = '0001-01-01' }
		if(pedido.lig_id_usuario == null){ throw 'lig_id_usuario iválido' }

		return await this.details( await Pedido.create(pedido));
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(pedido) {
	const foundItem = await Pedido.findOne({ where: { codigo: helper.verificarDecodificarPk(pedido.codigo) } });
	if (!foundItem) {
		res.send({
			message: `Pedido ${id} não encontrado.`
		});
	}

	await foundItem.update(pedido)
		.then(result => {
			return result
		})
		.catch(err => {
			throw err
		});
}

module.exports.delete = async function(ids) {
	var list_ids = [];

	ids.forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Pedido.destroy({ where: { codigo: { [Op.in]: list_ids } }})
        .then(result => {
            return result
        })
        .catch(err => {
            throw err
        })
}