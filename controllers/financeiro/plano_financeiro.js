const Op = require('sequelize').Op;
const PlanoFinanc = require('../../models/financeiro/plano_financeiro');
const PlanoContabil = require('../../models/contabil/plano_contabil');
const PlanoContabilRec = require('../../models/contabil/plano_contabil_receita');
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

	var campo = "codigo";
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
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, nome: { [Op.like]: `%${req.query.texto}%` } } });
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
		where.push({ ativo: `${req.query.ativo}` });
	}

	let planos = null;
	if (limit == -1)
		planos = await PlanoFinanc.findAll({ where: where, order: [[campo, ordem]] });
	else
		planos = await PlanoFinanc.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const planos_count = await PlanoFinanc.count({ where });
	res.json({ "total": planos_count, "data": planos });
}

module.exports.read = async function (req, res) {
	const plano = await PlanoFinanc.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, include: [{ model: PlanoContabil }, { model: PlanoContabilRec, as: 'plano_contabil_receita' }] });
	res.json(plano);
}
