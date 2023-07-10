const Op = require('sequelize').Op;
const PermissoesModulo = require('../../models/vendas/permissoes_modulo');
const PermissoesItem = require('../../models/vendas/permissoes_item');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	if (typeof req.query.offset === 'undefined') {
		var offset = 0;
	} else {
		var offset = parseInt(req.query.offset);
	}
	if (typeof req.query.limit === 'undefined') {
		var limit = 100;
	} else {
		var limit = parseInt(req.query.limit);
	}

	var campo = "id";
	var ordem = "desc";
	if (typeof req.query.ordem !== 'undefined') {
		var req_ordem = JSON.parse(req.query.ordem);
		if (typeof req_ordem[0].campo !== 'undefined') {
			campo = req_ordem[0].campo;
		}
		if (typeof req_ordem[0].ordem !== 'undefined') {
			var ordem = req_ordem[0].ordem;
		}
	}

	var where = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
		where.push({ [Op.or]: { 
			ID: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, 
			descricao: { [Op.like]: `%${req.query.texto}%` } 
		} });
	}
	if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
		if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
		}
		if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
		}
	}
	if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
		if (req.query.ativo == "S")
			req.query.ativo = -1;
		else if (req.query.ativo == "N")
			req.query.ativo = 0;
		where.push({ ativo: `${req.query.ativo}` });
	}

	let permissoes_modulo = null;
	if (limit == -1)
		permissoes_modulo = await PermissoesModulo.findAll({ where: where, order: [[campo, ordem]] });
	else
		permissoes_modulo = await PermissoesModulo.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const permissoes_modulo_count = await PermissoesModulo.count({ where });
	res.json({ "total": permissoes_modulo_count, "data": permissoes_modulo });
}

module.exports.modulo = async function (req, res) {
	const permissoes_modulo = await PermissoesModulo.findOne({ 
		where: { id: helper.verificarDecodificarPk(req.params.id) }, 
		include: PermissoesItem, subQuery: true 
	});
	//const permissoes_modulo = await PermissoesModulo.findOne({ where: { id: helper.verificarDecodificarPk(req.params.id) }});
	res.json(permissoes_modulo);
}
