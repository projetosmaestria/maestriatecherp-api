const Op = require('sequelize').Op;
const Setor = require('../../models/compra/setor');
const Empresa = require('../../models/parametro/empresa');
const helper = require('../../utils/helper.util');
const Produto = require('../../models/compra/produto');
const ProdutoSetor = require('../../models/compra/produto_setor');
const UnidadeProduto = require('../../models/compra/unidade_produto');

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
		if (typeof req_ordem[0].campo !== 'undefined' && req_ordem[0].campo != '') {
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

	let setores = null;
	let order_obj = [[campo, ordem]];
	if (campo.includes("empresa.")) {
		campo = campo.split(".")[1];
		order_obj = [[Empresa, campo, ordem]];
    }
	if (limit == -1)
		setores = await Setor.findAll({ where: where, order: order_obj, include: Empresa });
	else
		setores = await Setor.findAll({ where: where, offset: offset, limit: limit, order: order_obj, include: Empresa});

	const setores_count = await Setor.count({ where });
	res.json({ "total": setores_count, "data": setores });
}

module.exports.read = async function(req, res) {
	const setor = await Setor.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, include: Empresa });
	res.json(setor);
}

module.exports.create = async function(req, res) {
    let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	req.body.padrao_producao = (typeof req.body.padrao_producao === 'undefined') ? "" : req.body.padrao_producao;
	req.body.padrao_venda = (typeof req.body.padrao_producao === 'undefined') ? "" : req.body.padrao_producao;
	req.body.padrao_compra = (typeof req.body.padrao_producao === 'undefined') ? "" : req.body.padrao_producao;
	const setor = await Setor.create(req.body);

	const produtos = await Produto.findAll({ where: { ativo: "S" }, include: [{ model: UnidadeProduto, as: 'unidade_produto', where: { padr_ent: 'S' } }] });
	const bulk_produtos = [];
	produtos.forEach(async produto => {
		//const unidProd = await UnidadeProduto.findOne({where: {produto: helper.verificarDecodificarPk(produto.codigo), padr_ent: 'S'}});
		//if(unidProd != null){
			bulk_produtos.push({
					produto: helper.verificarDecodificarPk(produto.codigo),
					setor: helper.verificarDecodificarPk(setor.codigo),
					id_unid_prod: produto.unidade_produto.codigo,
					fator_qtde: produto.unidade_produto.fator_qtde,
					estoque: 0,
					local_produto: '',
					estoque_minimo: 0
			});
		//}
	});
	
	ProdutoSetor.bulkCreate(bulk_produtos)
		.then(function (response) {
			res.json(setor);
		})
		.catch(function (error) {
			console.log(error);
			res.status(500).send({
				message: "Erro no cadastro do setor."
			});
		});
	
}

module.exports.update = async function(req, res) {
    const id = req.params.id;

	const foundItem = await Setor.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Setor ${id} não encontrado.`
		});
	}
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Setor ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Setor ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do setor " + id
			});
		});
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];
	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await ProdutoSetor.destroy({ where: { setor: { [Op.in]: list_ids } } })
		.then(num => {
			Setor.destroy({ where: { codigo: { [Op.in]: list_ids } } });

			if (num > 0) {
				res.send({
					message: `Setor(s) ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Setor(s) ${id} não encontrado(s)!`
				});
			}

		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remoção do(s) Setor(s) " + id
			});
		});

}