const Op = require('sequelize').Op;
const CentroCusto = require('../../models/financeiro/centro_custo');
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

	let centro_custos = null;
	if (limit == -1)
		centro_custos = await CentroCusto.findAll({ where: where, order: [[campo, ordem]] });
	else
		centro_custos = await CentroCusto.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const centro_custos_count = await CentroCusto.count({ where });
	res.json({ "total": centro_custos_count, "data": centro_custos });
}

module.exports.read = async function (req, res) {
	const centro_custo = await CentroCusto.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
	res.json(centro_custo);
}

module.exports.create = async function (req, res) {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const centro_custo = await CentroCusto.create(req.body);
	res.json(centro_custo);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	await CentroCusto.update(req.body, {
		where: { codigo: helper.verificarDecodificarPk(id) }, logging: console.log
	})
		.then(num => {
			if (num == 1) {
				res.send({
					message: `Centro de custo ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Centro de custo ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do centro de custo " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(verificarDecodificarPk(value));
	});
	await CentroCusto.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Centro de custo(s) ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Centro de custo(s) ${id} não encontrado(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remoção do(s) centro de custo(s) " + id
			});
		});
}