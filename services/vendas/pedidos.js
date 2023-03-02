const Op = require('sequelize').Op;
const Pedido = require('../../models/vendas/pedido');
const PedidoItem = require('../../models/vendas/pedido_item');
const Cliente = require('../../models/geral/cliente')
const helper = require('../../utils/helper.util');

async function pedidoItem(pedido){
	if(pedido.produtos != null){
		let item_ids = []
		for(let i = 0; i < pedido.produtos.length; i++){
			let itemSalvo = null
			if(pedido.produtos[i].codigo){
				itemSalvo = await PedidoItem.update(pedido.produtos[i])
			}else{
				itemSalvo = await PedidoItem.create(pedido.produtos[i])
			}
			item_ids.push(itemSalvo.codigo)
		}

		const itens = await PedidoItem.findAll({where: {orcamento: pedido.codigo }})
		for(let i = 0; i < itens.length; i++){
			let achou = false
			for(let x = 0; x < item_ids.length; x++){
				achou = itens[i].codigo == item_ids[x]
			}

			if(!achou){
				await PedidoItem.destroy(itens[i])
			}
		}
	}

	return itemSalvo
}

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
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		let hora = datetime[1].split('.')[0];
		
		pedido.cliente = helper.verificarDecodificarPk(pedido.cliente)
		pedido.data_cadastro = data
		pedido.hora_cadastro = hora
		if(pedido.data_cancelamento == null){ pedido.data_cancelamento = '0001-01-01' }
		if(pedido.lig_id_usuario == null){ throw 'lig_id_usuario iválido' }

		const pedidoSalvo = await Pedido.create(pedido)
		pedido.codigo = pedidoSalvo.codigo

		pedidoItem(pedido)

		return await this.details(pedidoSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(pedido) {
	try{
		const foundItem = await Pedido.findOne({ where: { codigo: pedido.codigo } });
		
		if (!foundItem) {
			throw `Pedido ${id} não encontrado.`
		}
		
		pedido.cliente = helper.verificarDecodificarPk(pedido.cliente)
		if(pedido.data_cancelamento == null){ pedido.data_cancelamento = '0001-01-01' }
		if(pedido.lig_id_usuario == null){ throw 'lig_id_usuario iválido' }
		
		return await foundItem.update(pedido)
			.then(async result => {
				pedidoItem(pedido)

				return await result.dataValues;
			})
			.catch(err => {
				throw err
			});
	}catch(erro){
		throw erro
	}
}

module.exports.delete = async function(ids) {
	try{
	await Pedido.destroy({ where: { codigo: { [Op.in]: ids } }})
        .then(result => {
            return result
        })
        .catch(err => {
            throw err
        })
	}catch(erro){
		throw erro
	}
}