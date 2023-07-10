const Op = require('sequelize').Op;
const TabelaPreco = require('../../models/compra/tabela_preco');
const TabelaPrecoProduto = require('../../models/compra/tabela_precos_produtos');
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

	let tabelas = null;
	let order_obj = [[campo, ordem]];
	if (campo.includes("empresa.")) {
		campo = campo.split(".")[1];
		order_obj = [[Empresa, campo, ordem]];
    }
	if (limit == -1)
		tabelas = await TabelaPreco.findAll({ where: where, order: order_obj });
	else
    tabelas = await TabelaPreco.findAll({ where: where, offset: offset, limit: limit, order: order_obj});

	const tabelas_count = await TabelaPreco.count({ where });
	res.json({ "total": tabelas_count, "data": tabelas });
}

module.exports.read = async function(req, res) {
	const tabela = await TabelaPreco.findOne({ 
		where: { 
			codigo: helper.verificarDecodificarPk(req.params.id) 
		}, 
		include: TabelaPrecoProduto 
	});

	res.json(tabela);
}

module.exports.create = async function(req, res) {
    let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const tabela = await TabelaPreco.create(req.body);
	res.json(tabela);
}

module.exports.update = async function(req, res) {
    const id = req.params.id;

	const foundItem = await TabelaPreco.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Tabela de preços ${id} não encontrada.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Tabela de preços ${id} atualizada.`
				});
			} else {
				res.send({
					message: `Tabela de preços ${id} não foi encontrado ou algum dado não pôde ser alterada!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização da tabela de preços " + id
			});
		});
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];
	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await TabelaPreco.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Tabela de preços(s) ${id} removida(s).`
			});
		} else {
			res.send({
				message: `Tabela de preços(s) ${id} nãoo encontrada(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção da(s) tabela de preços(s) " + id
		});
	});
}