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
	
	let data = await Projeto.findAll(helper.criaCondicaoLista(params, where));
	let total = await Projeto.count({ where: {ativo: 'S'}});

	return {total, data}
}
