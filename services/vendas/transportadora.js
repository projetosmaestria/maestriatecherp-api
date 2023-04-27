const Op = require('sequelize').Op;
const Transportadora = require('../../models/vendas/transportadora');
const Fornecedor = require('../../models/compra/fornecedor');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
    try{
        var where = [];
        if (typeof params.texto !== 'undefined' && params.texto != '') {
            where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, nome: { [Op.like]: `%${params.texto}%` } } });
        }

        if (typeof params.filial !== 'undefined' && params.filial != '') {
            where.push({ [Op.and]: { empresa_id: params.filial } });
        }
        
        let transportadoras = await Transportadora.findAll(helper.criaCondicaoLista(params, where));
		let lista = []
		for(let i = 0; i < transportadoras.length; i++){
			let t = transportadoras[i].dataValues;
			t.fornecedor = await Fornecedor.findOne({ where: { codigo: t.fornecedor_id, ativo: 'S' }});
			lista.push(t)
		}
        return lista
        
    }catch(erro){
        throw erro
    }
}

module.exports.details = async function(params) {
	let transportadora = await Transportadora.findOne({ where: { codigo: params.codigo }});
	if(transportadora != null){
		transportadora = transportadora.dataValues
		transportadora.fornecedor = await Fornecedor.findOne({ where: { codigo: transportadora.fornecedor_id }});
	}
    return transportadora
}

module.exports.create = async function(transportadora) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		const transportadorasSalvo = await transportadora.create(transportadora)
		
        return await this.details(transportadorasSalvo);
    }catch(erro){
        throw erro
    }
}

module.exports.update = async function(transportadora) {
	try{
		const foundItem = await Transportadora.findOne({ where: { codigo: transportadora.codigo } });
		
		if (!foundItem) {
			throw `Transportadora ${id} não encontrada.`
		}

		delete transportadora.data_cadastro

		return await foundItem.update(transportadora)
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
	    await Transportadora.destroy({ where: { codigo: { [Op.in]: ids } }})
	}catch(erro){
		throw erro
	}
}