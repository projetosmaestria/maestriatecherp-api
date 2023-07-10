const Op = require('sequelize').Op;
const Servico = require('../../models/compra/servico');
const Marca = require('../../models/compra/marca');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ 
            [Op.or]: { 
                codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, 
                aplicacao: { [Op.like]: `%${params.texto}%` }, 
            } 
        });
	}
	
    return await Servico.findAll(helper.criaCondicaoLista(params, where));
}

module.exports.details = async function(params) {
	try{
		let servico = await Servico.findOne({ where: { codigo: params.codigo }});
		if(servico != null){
			servico.marca = await Marca.findOne({ where: {codigo: servico.marca_id}})
		}

		return servico
	}catch(erro){
		throw erro
	}
}

module.exports.create = async function(servico) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		servico.data_cadastro = data

		const servicoSalvo = await servico.create(servico)
		
		servico.codigo = servicoSalvo.codigo
		
		return await this.details(servicoSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(servico) {
	try{
		const foundItem = await Servico.findOne({ where: { codigo: servico.codigo } });
		
		if (!foundItem) {
			throw `Servico ${id} não encontrado.`
		}

		delete servico.data_cadastro

		return await foundItem.update(servico)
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
	    await Servico.destroy({ where: { codigo: { [Op.in]: ids } }})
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