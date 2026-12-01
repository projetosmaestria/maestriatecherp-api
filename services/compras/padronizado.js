const Op = require('sequelize').Op;
const Padronizado = require('../../models/compra/padronizado');
const PadronizadoItem = require('../../models/compra/padronizado_item');
const Produto = require('../../models/compra/produto');
const Servico = require('../../models/compra/servico');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, descricao: { [Op.like]: `%${params.texto}%` }, descr_reduz: { [Op.like]: `%${params.texto}%` } } });
	}
	
    let padronizados = await Padronizado.findAll(helper.criaCondicaoLista(params, where));
	
	return padronizados
}

module.exports.details = async function(params) {
	try{
		let padronizado = await Padronizado.findOne({ where: { codigo: params.codigo }});
		if(padronizado != null){
			padronizado = padronizado.dataValues
			padronizado.itens = await PadronizadoItem.findAll({ where: {padronizado: padronizado.codigo}})

			if(padronizado.itens != null){
				for(let i = 0; i < padronizado.itens.length; i++){
					padronizado.itens[i] = padronizado.itens[i].dataValues
					
					if(padronizado.prod_serv == 'P'){
						padronizado.itens[i].produto = await Produto.findOne({ where: {codigo: padronizado.itens[i].prod_serv}})
					}else{
						padronizado.itens[i].servico = await Servico.findOne({ where: {codigo: padronizado.itens[i].prod_serv}})
					}
				}
			}
		}
		return padronizado
	}catch(erro){
		throw erro
	}
}

module.exports.create = async function(padronizado) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		padronizado.data_cadastro = data

		const padronizadoSalvo = await Padronizado.create(padronizado)
		
		padronizado.codigo = padronizadoSalvo.codigo
		
		return await this.details(padronizadoSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(padronizado) {
	try{
		const foundItem = await Padronizado.findOne({ where: { codigo: padronizado.codigo } });
		
		if (!foundItem) {
			throw `Padronizado ${id} não encontrado.`
		}

		delete padronizado.data_cadastro

		return await foundItem.update(padronizado)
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
	    await Padronizado.destroy({ where: { codigo: { [Op.in]: ids } }})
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