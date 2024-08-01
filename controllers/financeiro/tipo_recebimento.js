const Op = require('sequelize').Op;
const TipoReceb = require('../../models/financeiro/tipo_recebimento');
const helper = require('../../utils/helper.util');
const ClienteTiposRecebimento = require('../../models/geral/cliente_tipos_recebimento');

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
	if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
		where.push({ ativo: `${req.query.ativo}` });
	}
	if (typeof req.query.cliente !== 'undefined' && req.query.cliente != '') {
		let recebs_cliente = await ClienteTiposRecebimento.findAll({ where: {cliente_id: req.query.cliente }});

		if (recebs_cliente.length > 0) {
			let list_ids = [];
			for (let i = 0; i < recebs_cliente.length; i++) {
				let r = recebs_cliente[i].dataValues
				list_ids.push(r.tipo_recebimento_id)
			}

			where.push({ codigo: { [Op.in]: list_ids } });
		}
	}

	let tipos_receb = null;
	if (limit == -1)
		tipos_receb = await TipoReceb.findAll({ where: where, order: [[campo, ordem]] });
	else
		tipos_receb = await TipoReceb.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const tipos_receb_count = await TipoReceb.count({ where: where });
	res.json({ "total": tipos_receb_count, "data": tipos_receb });
}

module.exports.read = async function (req, res) {
	const tipo_receb = await TipoReceb.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
	res.json(tipo_receb);
}
