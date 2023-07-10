const Op = require('sequelize').Op;
const Departamento = require('../../models/compra/departamento');
const helper = require('../../utils/helper.util');

module.exports.index = async function(req, res) {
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
		if (req.query.ativo == "S")
			req.query.ativo = -1;
		else if (req.query.ativo == "N")
			req.query.ativo = 0;
		where.push({ ativo: `${req.query.ativo}` });
	}

	let departamentos = null;
	if (limit == -1)
        departamentos = await Departamento.findAll({ where: where, order: [[campo, ordem]] });
	else
		departamentos = await Departamento.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const departamentos_count = await Departamento.count({ where });
	res.json({ "total": departamentos_count, "data": departamentos });
}

module.exports.read = async function(req, res) {
	const departamento = await Departamento.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }});
	res.json(departamento);
}

module.exports.create = async function(req, res) {
    let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const departamento = await Departamento.create(req.body);
	res.json(departamento);
}

module.exports.update = async function(req, res) {
    const id = req.params.id;

	const foundItem = await Departamento.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Departamento ${id} não encontrado.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Departamento ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Departamento ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do departamento " + id
			});
		});
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];
	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});
	await Departamento.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Departamento(s) ${id} removido(s).`
			});
		} else {
			res.send({
				message: `Departamento(s) ${id} nãoo encontrado(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção do(s) departamento(s) " + id
		});
	});
}