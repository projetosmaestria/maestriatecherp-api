const Op = require('sequelize').Op;
const Grupo = require('../../models/geral/grupo');
const Subgrupo = require('../../models/geral/subgrupo');
const helper = require('../../utils/helper.util');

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
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, descricao: { [Op.like]: `%${req.query.texto}%` }, "$grupo.nome$": { [Op.like]: `%${req.query.texto}%` } } });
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
	if (typeof req.query.cod_grupo !== 'undefined' && req.query.cod_grupo != '') {
		where.push({ cod_grupo: `${req.query.cod_grupo}` });
	}

	let subgrupos = null;
	let order_obj = [[campo, ordem]];
	if (campo.includes("grupo.")) {
		campo = campo.split(".")[1];
		order_obj = [['grupo', campo, ordem]];
	}

	if (limit == -1)
		//subgrupos = await Subgrupo.findAll({ where: where, order: [[campo, ordem]], include: [{ model: Grupo, as: 'cad_pgru' }] });
		subgrupos = await Subgrupo.findAll({ where: where, order: order_obj, include: [{ model: Grupo, as: 'grupo' }] });
	else
		//subgrupos = await Subgrupo.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]], include: [{ model: Grupo, as: 'cad_pgru' }] });
		subgrupos = await Subgrupo.findAll({ where: where, offset: offset, limit: limit, order: order_obj, include: [{ model: Grupo, as: 'grupo' }] });

	const subgrupos_count = await Subgrupo.count({ where });
	res.json({ "total": subgrupos_count, "data": subgrupos });
};

module.exports.read = async (req, res) => {
	const subgrupo = await Subgrupo.findOne({ where: { id: helper.verificarDecodificarPk(req.params.id) }, include: [{ model: Grupo, as: 'grupo' }] });
	res.json(subgrupo);
};

module.exports.create = async (req, res) => {
	const last_subgrupo = await Subgrupo.findOne({ where: { "cod_grupo": helper.verificarDecodificarPk(req.body.cod_grupo) }, order: [["codigo", "desc"]] });

	if (last_subgrupo)
		req.body.codigo = last_subgrupo.codigo + 1;
	else
		req.body.codigo = 1;

	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];

	req.body.cod_grupo = helper.verificarDecodificarPk(req.body.cod_grupo);

	await Subgrupo.create(req.body)
		.then(function (item) {
			res.json(item);
		})
		.catch(function (err) {
			console.log(err)
			res.status(400).json({ message: err.message });
		});
};

module.exports.update = async (req, res) => {
	const id = req.params.id;

	const foundItem = await Subgrupo.findOne({ where: { id: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Subgrupo ${id} não encontrado.`
		});
	}

	req.body.codigo = 1;
	if (foundItem.cod_grupo != helper.verificarDecodificarPk(req.body.cod_grupo)) {
		const last_subgrupo = await Subgrupo.findOne({ where: { "cod_grupo": helper.verificarDecodificarPk(req.body.cod_grupo) }, order: [["codigo", "desc"]] });

		if (last_subgrupo) {
			req.body.codigo = last_subgrupo.codigo + 1;
			req.body.cod_grupo = helper.verificarDecodificarPk(req.body.cod_grupo);
        }
    }

	await foundItem.update(req.body)
		.then(num => {
			if (num) {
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

module.exports.delete = async (req, res) => {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await Subgrupo.destroy({ where: { id: { [Op.in]: list_ids } } })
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
