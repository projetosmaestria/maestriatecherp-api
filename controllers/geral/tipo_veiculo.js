const Op = require('sequelize').Op;
const Tipo_Veiculo = require('../../models/geral/tipo_veiculo');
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
		where.push({ [Op.or]: { id: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, descricao: { [Op.like]: `%${req.query.texto}%` } } });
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

	let tipo_veiculo = null;
	if (limit == -1)
		tipo_veiculo = await Tipo_Veiculo.findAll({ where: where, order: [[campo, ordem]] });
	else
		tipo_veiculo = await Tipo_Veiculo.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const tipo_veiculo_count = await Tipo_Veiculo.count({ where });
	res.json({ "total": tipo_veiculo_count, "data": tipo_veiculo });
}

module.exports.read = async function (req, res) {
	const Tipo = await Tipo_Veiculo.findOne({ where: { id: helper.verificarDecodificarPk(req.params.id) } });
	res.json(Tipo);
}

module.exports.create = async function (req, res) {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const Tipo = await Tipo_Veiculo.create(req.body);
	res.json(Tipo);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await Tipo_Veiculo.findOne({ where: { id: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Tipo de Veículo ${id} n�o encontrado.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Tipo de Veículo ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Tipo de Veículo ${id} n�o foi encontrada ou algum dado n�o p�de ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualiza��o do tipo de veículo " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Tipo.destroy({ where: { id: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Tipo(s) de Veículo ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Tipo(s) de Veículo ${id} n�o encontrado(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remo��o do(s) tipo(s) de veículos " + id
			});
		});
}