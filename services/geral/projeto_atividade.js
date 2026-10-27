const Op = require('sequelize').Op;
const Atividade = require('../../models/geral/projetos_atividade');
const helper = require('../../utils/helper.util');

module.exports.list = async function (params) {
	var where = [];
	if (typeof params.codigo !== 'undefined' && params.codigo != '') {
		where.push({ [Op.and]: { id_atividade: { [Op.like]: `%${params.codigo}%` } } });
	}
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ [Op.and]: { descricao: { [Op.like]: `%${params.texto}%` } } });
	}
	if (typeof params.id_projeto !== 'undefined' && params.id_projeto != '') {
		where.push({ [Op.and]: { lig_id_projeto: params.id_projeto } });
	}
	
	if (!params.ordem) {
		params.ordem = { campo: 'id_atividade', ordem: 'desc' }
	}
	
	const condicao = helper.criaCondicaoLista({ ...params, ativo: undefined }, where);
	let data = await Atividade.findAll(condicao);
	let total = await Atividade.count({ where: condicao.where });

	return {total, data}
}

module.exports.details = async function (params) {
	try {
		if(params.codigo != undefined)
			return await Atividade.findOne({ where: { id_atividade: params.codigo }});
		return null
	} catch (erro) {
		throw erro
	}
}
