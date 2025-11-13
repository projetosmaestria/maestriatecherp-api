const Op = require('sequelize').Op;
const FichasTermoItens = require('../../models/auxiliares/fichas_termo_itens');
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
	let fichas_termo_itens = null;
	if (limit == -1)
		fichas_termo_itens = await FichasTermoItens.findAll({ where: where, order: [[campo, ordem]] });
	else
		fichas_termo_itens = await FichasTermoItens.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	res.json({ "data": fichas_termo_itens });
}


module.exports.read = async function (req, res) {
	console.log('AQUI')
    const fichas_termo_itens = await FichasTermoItens.findOne({
        where: { codigo: helper.verificarDecodificarPk(req.params.id) }
    });
    res.json(fichas_termo_itens);
};


module.exports.create = async function (req, res) {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const fichas_termo_itens = await FichasTermoItens.create(req.body);
	res.json(fichas_termo_itens);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await FichasTermoItens.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `fichas_termo_itens ${id} n�o encontrada.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `fichas_termo_itens ${id} atualizada.`
				});
			} else {
				res.send({
					message: `fichas_termo_itens ${id} n�o foi encontrada ou algum dado n�o p�de ser alterada!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualiza��o da fichas_termo_itens " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await FichasTermoItens.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Itens da(s) Ficha(s) Termonológica(s) ${id} removida(s).`
				});
			} else {
				res.send({
					message: `Itens da(s) Ficha(s) Termonológica(s) ${id} n�o encontrada(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remo��o da(s) Itens da(s) Ficha(s) Termonológica(s) " + id
			});
		});
}

module.exports.findByFichaTermoId = async function (req, res) {
    const ficha_termo_id = req.params.ficha_termo_id;
    const fichas_termo_itens = await FichasTermoItens.findAll({
        where: { ficha_termo_id: ficha_termo_id },
        order: [['ordem_exibicao', 'ASC']]
    });
    res.json({ data: fichas_termo_itens });
};
