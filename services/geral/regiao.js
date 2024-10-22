const Op = require('sequelize').Op;
const Regiao = require('../../models/geral/regiao');
const Subregiao = require('../../models/geral/subregiao');
const helper = require('../../utils/helper.util');

module.exports.list = async function (params) {
	var where = [];
	if (typeof params.codigo !== 'undefined' && params.codigo != '') {
		where.push({ [Op.and]: { id_projeto: { [Op.like]: `%${params.codigo}%` } } });
	}
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ [Op.and]: { descricao: { [Op.like]: `%${params.texto}%` } } });
	}

	if (!params.ordem) {
		params.ordem = { campo: 'codigo', ordem: 'desc' }
	}
	
	let data = await Regiao.findAll(helper.criaCondicaoLista(params, where));
	let total = await Regiao.count();

	return {total, data}
}

module.exports.details = async function (params) {
	try {
		if(params.codigo == undefined)
            return null
        
        let regiao = await Regiao.findOne({ where: { codigo: params.codigo }});
        if (regiao)
        {
            regiao = regiao.dataValues
            regiao.subregioes = await Subregiao.findAll({ where: {regiao: regiao.codigo}})
        }
        
        return regiao
	} catch (erro) {
		throw erro
	}
}
