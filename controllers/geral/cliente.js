const Op = require('sequelize').Op;
const Cliente = require('../../models/geral/cliente');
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

	let clientes = null;
	if (limit == -1)
		clientes = await Cliente.findAll({ where: where, order: [[campo, ordem]] });
	else
		clientes = await Cliente.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const clientes_count = await Cliente.count({ where });
	res.json({ "total": clientes_count, "data": clientes });
}

module.exports.read = async function (req, res) {
	const cliente = await Cliente.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
	res.json(cliente);
}

module.exports.create = async function (req, res) {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	req.body.observacoes = (req.body.observacoes) ? req.body.observacoes : '';
	req.body.obs_bancaria = (req.body.obs_bancaria) ? req.body.obs_bancaria : '';
	req.body.obs_comercial1 = (req.body.obs_comercial1) ? req.body.obs_comercial1 : '';
	req.body.obs_comercial2 = (req.body.obs_comercial2) ? req.body.obs_comercial2 : '';
	req.body.obs_comercial3 = (req.body.obs_comercial3) ? req.body.obs_comercial3 : '';
	req.body.obs_pessoal = (req.body.obs_pessoal) ? req.body.obs_pessoal : '';
	const cliente = await Cliente.create(req.body);
	res.json(cliente);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await Cliente.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Cliente ${id} não encontrado.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Cliente ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Cliente ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do cliente " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Cliente.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Cliente(s) ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Cliente(s) ${id} não encontrado(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remoção do(s) cliente(s) " + id
			});
		});
}