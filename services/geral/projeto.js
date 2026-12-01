const Op = require('sequelize').Op;
const Projeto = require('../../models/geral/projeto');
const helper = require('../../utils/helper.util');

module.exports.list = async function (params) {
	var where = [];
	if (typeof params.id_projeto !== 'undefined' && params.id_projeto != '') {
		where.push({ [Op.and]: { id_projeto: { [Op.like]: `%${params.id_projeto}%` } } });
	}
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ [Op.and]: { descricao: { [Op.like]: `%${params.texto}%` } } });
	}

	if (!params.ordem) {
		params.ordem = { campo: 'id_projeto', ordem: 'desc' }
	}
	
	const condicao = helper.criaCondicaoLista(params, where);
	let data = await Projeto.findAll(condicao);
	let total = await Projeto.count({ where: condicao.where });

	return {total, data}
}

module.exports.details = async function (params) {
	try {
		if(params.codigo != undefined)
			return await Projeto.findOne({ where: { id_projeto: params.codigo }});
		return null
	} catch (erro) {
		throw erro
	}
}
