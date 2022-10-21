const Op = require('sequelize').Op;
const RedeGrupo = require('../../models/geral/rede_grupo');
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

	let redes_grupo = null;
	if (limit == -1)
		redes_grupo = await RedeGrupo.findAll({ where: where, order: [[campo, ordem]] });
	else
		redes_grupo = await RedeGrupo.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const redes_grupo_count = await RedeGrupo.count({ where });
	res.json({ "total": redes_grupo_count, "data": redes_grupo });
}

module.exports.read = async function (req, res) {
	const rede_grupo = await RedeGrupo.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) } });
	res.json(rede_grupo);
}

module.exports.create = async function (req, res) {
	const rede_grupo = await RedeGrupo.create(req.body);
	res.json(rede_grupo);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await RedeGrupo.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Rede grupo ${id} não encontrado.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Rede de grupo ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Rede de grupo ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização da rede de grupo " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await RedeGrupo.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Rede(s) de grupo ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Rede(s) de grupo ${id} não encontrado(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remoção da(s) rede(s) de grupo " + id
			});
		});
}