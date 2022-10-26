const Op = require('sequelize').Op;
const TipoPedido = require('../../models/geral/tipo_pedido');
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
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, 'TIPO': { [Op.like]: `%${req.query.texto}%` } } });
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
			req.query.ativo = 1;
		else if (req.query.ativo == "N")
			req.query.ativo = 0;
		where.push({ ativo: `${req.query.ativo}` });
	}
	if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
		where.push({ ativo: `${req.query.ativo}` });
	}

	let tipos_pedido = null;
	if (limit == -1)
		tipos_pedido = await TipoPedido.findAll({ where: where, order: [[campo, ordem]] });
	else
		tipos_pedido = await TipoPedido.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const tipos_pedido_count = await TipoPedido.count({ where });
	res.json({ "total": tipos_pedido_count, "data": tipos_pedido });
}

module.exports.read = async function (req, res) {
	const tipo_pedido = await TipoPedido.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
	res.json(tipo_pedido);
}

module.exports.create = async function (req, res) {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	if (req.body.ativo == "S")
		req.body.ativo = 1;
	else if (req.body.ativo == "N")
		req.body.ativo = 0;
	const tipo_pedido = await TipoPedido.create(req.body);
	res.json(tipo_pedido);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;
	if (req.body.ativo == "S")
		req.body.ativo = 1;
	else if (req.body.ativo == "N")
		req.body.ativo = 0;

	const foundItem = await TipoPedido.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Tipo de pedido ${id} não encontrado.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Tipo de pedido ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Tipo de pedido ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do tipo de pedido " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await TipoPedido.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Tipo(s) de pedido ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Tipo(s) de pedido ${id} não encontrado(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remoção do(s) tipo(s) de pedido " + id
			});
		});
}