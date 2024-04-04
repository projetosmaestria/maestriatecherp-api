const Op = require('sequelize').Op;
const TipoPedido = require('../../models/vendas/tipo_pedido');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
	try{
		var where = [];
		if (typeof params.texto !== 'undefined' && params.texto != '') {
			let txt = params.texto
			if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
				where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
			}else{
				where = helper.buscaTexto(txt, ['tipo'])
			}
			//where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, id_interna: { [Op.like]: `%${params.texto}%` }, cod_externo: { [Op.like]: `%${params.texto}%` } } });
		}
		
		let tipos = await TipoPedido.findAll(helper.criaCondicaoLista(params, where));
		
		for(let i = 0; i < tipos.length; i++){
			tipos[i] = tipos[i].dataValues
		}

		return tipos
	}catch(erro){
		throw erro
	}
}

module.exports.details = async function(params) {
	try{
		let tipo = await TipoPedido.findOne({ where: { codigo: params.codigo }});
		if(tipo != null)
			tipo = tipo.dataValues

		return tipo
	}catch(erro){
		throw erro
	}
}

module.exports.create = async function(tipo) {
	try{
    	let datetime = new Date().toISOString().replace('T', ' ').split('.')[0]
		
		tipo.data_cadastro = datetime
		const pedidoSalvo = await TipoPedido.create(tipo).catch(erro=>{
			console.log(erro)
		})
		
		return await this.details(pedidoSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(tipo) {
	try{
		const foundItem = await TipoPedido.findOne({ where: { codigo: tipo.codigo } });
		
		if (!foundItem) {
			throw `Tipo de Pedido ${id} não encontrado.`
		}
		
		return await foundItem.update(tipo)
			.then(async result => {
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
	await TipoPedido.destroy({ where: { codigo: { [Op.in]: ids } }})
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