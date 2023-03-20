const Op = require('sequelize').Op;
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ [Op.or]: { 'FILIAL': { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, razao_social: { [Op.like]: `%${params.texto}%` }, nome_fantasia: { [Op.like]: `%${params.texto}%` } } });
	}

    return await Empresa.findAll(helper.criaCondicaoLista(params, where));
}

module.exports.details = async function(params) {
	let empresa = await Empresa.findOne({ where: { codigo: params.codigo }});

	if(params.token_api.permitir_todas_empresas == 'N'){
        for(let i = 0; i < params.token_api.empresas; i++){

        }
    }

	return empresa
}

module.exports.create = async function(empresa) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		empresa.data_cadastro = data

		const empresaSalvo = await Empresa.create(empresa)
		
		return await this.details(empresaSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(empresa) {
	try{
		const foundItem = await Empresa.findOne({ where: { codigo: empresa.codigo } });
		
		if (!foundItem) {
			throw `Empresa ${id} não encontrada.`
		}

		delete empresa.data_cadastro

		return await foundItem.update(empresa)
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
	    await Empresa.destroy({ where: { codigo: { [Op.in]: ids } }})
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