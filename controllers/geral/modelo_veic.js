const Op = require('sequelize').Op;
const Modelo_Veiculo = require('../../models/geral/modelo_veic');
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
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, descricao: { [Op.like]: `%${req.query.texto}%` } } });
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

	let modelo_veiculo = null;
	if (limit == -1)
		modelo_veiculo = await Modelo_Veiculo.findAll({ where: where, order: [[campo, ordem]] });
	else
		modelo_veiculo = await Modelo_Veiculo.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const modelo_veiculo_count = await Modelo_Veiculo.count({ where });
	res.json({ "total": modelo_veiculo_count, "data": modelo_veiculo });
}

module.exports.read = async function (req, res) {
	const modelo = await Modelo_Veiculo.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
	res.json(modelo);
}

module.exports.create = async function (req, res) {
	const modelo = await Modelo_Veiculo.create(req.body);
	res.json(modelo);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await Modelo_Veiculo.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Modelo de Veículo ${id} n�o encontrada.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Modelo de Veículo ${id} atualizada.`
				});
			} else {
				res.send({
					message: `Modelo de Veículo ${id} n�o foi encontrada ou algum dado n�o p�de ser alterada!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualiza��o da Modelo de veículo " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Modelo.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Modelo(s) de Veículo ${id} removida(s).`
				});
			} else {
				res.send({
					message: `Modelo(s) de Veículo ${id} n�o encontrada(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remo��o da(s) Modelo(s) de veículos " + id
			});
		});
}