const Op = require('sequelize').Op;
const ItemOperacao = require('../../models/ppcp/itemoperacao');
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
	if (typeof req.query.operacao !== 'undefined' && req.query.operacao != '') {
		where.push({ operacao: helper.verificarDecodificarPk(req.query.operacao) });
	}

	let itens = null;
	if (limit == -1)
		itens = await ItemOperacao.findAll({ where: where, order: [[campo, ordem]] });
	else
		itens = await ItemOperacao.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	res.json({ "data": itens });
}

module.exports.read = async function (req, res) {
    const item = await ItemOperacao.findOne({
        where: { codigo: helper.verificarDecodificarPk(req.params.id) }
    });
    res.json(item);
};

module.exports.create = async function (req, res) {
	if (req.body.operacao) {
		req.body.operacao = helper.verificarDecodificarPk(req.body.operacao);
	}
	const item = await ItemOperacao.create(req.body);
	res.json(item);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await ItemOperacao.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Item de operação ${id} não encontrado.`
		});
	}
	if (req.body.operacao) {
		req.body.operacao = helper.verificarDecodificarPk(req.body.operacao);
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Item de operação ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Item de operação ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização del item de operação " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await ItemOperacao.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Item(ns) de operação ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Item(ns) de operação ${id} não encontrado(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remoção do(s) item(ns) de operação " + id
			});
		});
}
