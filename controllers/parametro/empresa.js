const Op = require('Sequelize').Op;
const Empresa = require('../../models/parametro/empresa');
const Hashids = require("hashids/cjs");
const hashids = new Hashids(process.env.SECRET, 30);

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
		where.push({ [Op.or]: { 'FILIAL': { [Op.like]: `%${hashids.decode(req.query.texto)}%` }, razao_social: { [Op.like]: `%${req.query.texto}%` }, nome_fantasia: { [Op.like]: `%${req.query.texto}%` } } });
	}
	if ((typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') || (typeof req.query.data_final !== 'undefined' && req.query.data_final != '')) {
		if (typeof req.query.data_inicial !== 'undefined' && req.query.data_inicial != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.gte]: `${req.query.data_inicial}` } } });
		}
		if (typeof req.query.data_final !== 'undefined' && req.query.data_final != '') {
			where.push({ [Op.and]: { data_cadastro: { [Op.lte]: `${req.query.data_final}` } } });
		}
	}
	if (typeof req.query.situacao !== 'undefined' && req.query.situacao != '') {
		where.push({ situacao: `${req.query.situacao}` });
	}

	let empresas = null;
	if (limit == -1)
		empresas = await Empresa.findAll({ where: where, order: [[campo, ordem]] });
	else
		empresas = await Empresa.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const empresas_count = await Empresa.count({ where });
	res.json({ "total": empresas_count, "data": empresas });
}

module.exports.read = async function (req, res) {
	const empresa = await Empresa.findOne({ where: { codigo: hashids.decode(req.params.id) } });
	res.json(empresa);
}