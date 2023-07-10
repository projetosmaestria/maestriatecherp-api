const Op = require('sequelize').Op;
const UnidadeMedida = require('../../models/compra/unidade_medida');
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
		where.push({ [Op.or]: { 
			codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, 
			descricao: { [Op.like]: `%${req.query.texto}%` } ,
			sigla: { [Op.like]: `%${req.query.texto}%` } ,
		}});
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

	let unid_medida = null;
	if (limit == -1)
    unid_medida = await UnidadeMedida.findAll({ where: where, order: [[campo, ordem]] });
	else
    unid_medida = await UnidadeMedida.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const unid_medida_count = await UnidadeMedida.count({ where });
	res.json({ "total": unid_medida_count, "data": unid_medida });
}

module.exports.read = async function(req, res) {
	const unid_medida = await UnidadeMedida.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }});
	res.json(unid_medida);
}

module.exports.create = async function(req, res) {
    let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const unid_medida = await UnidadeMedida.create(req.body);
	res.json(unid_medida);
}

module.exports.update = async function(req, res) {
    const id = req.params.id;

	const foundItem = await UnidadeMedida.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Unidade de Medida ${id} não encontrada.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Unidade de Medida ${id} atualizada.`
				});
			} else {
				res.send({
					message: `Unidade de Medida ${id} não foi encontrado ou algum dado não pôde ser alterada!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização da Unidade de Medida " + id
			});
		});
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];
	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});
	await UnidadeMedida.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Unidade(s) de Medida ${id} removida(s).`
			});
		} else {
			res.send({
				message: `Unidade(s) de Medida ${id} nãoo encontrada(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção da(s) Unidade(s) de Medida " + id
		});
	});
}