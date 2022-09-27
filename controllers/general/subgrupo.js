const Op = require('sequelize').Op;
const Subgrupo = require('../../models/general/subgrupo');
const Grupo = require('../../models/general/grupo');
require('../../models/general/subgrupo_assoc');

module.exports.index = async (req, res) => {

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
	var where_include = [];
	if (typeof req.query.texto !== 'undefined' && req.query.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${req.query.texto}%` }, descricao: { [Op.like]: `%${req.query.texto}%` }, "$grupo.nome$": { [Op.like]: `%${req.query.texto}%` } } });
	}
	if (typeof req.query.ativo !== 'undefined' && req.query.ativo != '') {
		where.push({ ativo: `${req.query.ativo}` });
	}

	let subgrupos = null;
	if (limit == -1)
		subgrupos = await Subgrupo.findAll({ where: where, order: [[campo, ordem]], include: [{ model: Grupo, as: 'grupo' }] });
	else
		subgrupos = await Subgrupo.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]], include: [{ model: Grupo, as: 'grupo' }] });

	//const subgrupos = await Subgrupo.findAll({ offset: offset, limit: limit });


	const subgrupos_count = await Subgrupo.count({ where, include: [{ model: Grupo, as: 'grupo' }] });
	res.json({ "total": subgrupos_count, "data": subgrupos });
};

module.exports.read = async (req, res) => {
	const subgrupo = await Subgrupo.findByPk(req.params.id, { include: [{ model: Grupo, as: 'grupo' }] });
	res.json(subgrupo);
};

module.exports.update = async (req, res) => {
	const id = req.params.id;

	await Subgrupo.update(req.body, {
		where: { ID: id }
	})
		.then(num => {
			if (num == 1) {
				res.send({
					message: `Subgrupo ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Subgrupo ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do subgrupo " + id
			});
		});

};

module.exports.create = async (req, res) => {
	const last_subgrupo = await Subgrupo.findOne({ where: { "cod_grupo": req.body.cod_grupo }, order: [["codigo", "desc"]] });

	if (last_subgrupo)
		req.body.codigo = last_subgrupo.codigo + 1;
	else
		req.body.codigo = 1;

	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];

	await Subgrupo.create(req.body)
		.then(function (item) {
			res.json(item);
		})
		.catch(function (err) {
			console.log(err)
			res.status(400).json({ message: err.message });
		});
};

module.exports.delete = async (req, res) => {
	const id = req.params.id;
	await Subgrupo.destroy({ where: { id: { [Op.in]: id.split(',') } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Subgrupo(s) ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Subgrupo(s) ${id} não encontrado(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remoção do(s) subgrupo(s) " + id
			});
		});
};
