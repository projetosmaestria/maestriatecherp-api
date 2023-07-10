const Op = require('sequelize').Op;
const Colaborador = require('../../models/vendas/colaborador');
const Permissoes = require('../../models/vendas/permissoes')
const helper = require('../../utils/helper.util');
const auth = require('../auth');
const { createHash } = require('crypto');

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
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, nome: { [Op.like]: `%${req.query.texto}%` }, apelido: { [Op.like]: `%${req.query.texto}%` } } });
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
	
	let colaboradores = null;
	if (limit == -1)
    colaboradores = await Colaborador.findAll({ where: where, order: [[campo, ordem]] });
	else
    colaboradores = await Colaborador.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const colab_count = await Colaborador.count({ where });
	res.json({ "total": colab_count, "data": colaboradores });
}

module.exports.read = async function(req, res) {
	const colaborador = await Colaborador.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }/*, include: Permissoes, subQuery: true */});
	if(colaborador != null){
		const permissoes = await Permissoes.findAll({where: {colaborador: colaborador.codigo}})

		colaborador.dataValues.permissoes = []
		for(let i = 0; i < permissoes.length; i++){
			colaborador.dataValues.permissoes.push(permissoes[i].dataValues)
		}
	}
	res.json(colaborador);
}

module.exports.create = async function(req, res) {
    let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];

	if(auth.validaSenha(req.body.senha)){
		req.body.senha = createHash('sha256').update(req.body.senha).digest('hex');
	}else{
		return res.status(500).send({message:'Senha fora do padrão aceito'});
	}
	
	const colaborador = await Colaborador.create(req.body);

	// Permissões
	if(req.body.permissoes != undefined){
		for(let i = 0; i < req.body.permissoes.length; i++){
			Permissoes.create({
				operacoes: req.body.permissoes[i],
				colaborador: helper.verificarDecodificarPk(colaborador.codigo)
			})
		}
	}

	res.json(colaborador);
}

module.exports.update = async function(req, res) {
    const id = req.params.id;

	const foundItem = await Colaborador.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Colaborador ${id} não encontrado.`
		});
	}


	// definir regras de senha
	if(req.body.senha){
		if(auth.validaSenha(req.body.senha)){
			req.body.senha = createHash('sha256').update(req.body.senha).digest('hex');
		}else{
			return res.status(500).send({message:'Senha fora do padrão aceito'});
		}
	}


	// Permissões
	if(req.body.permissoes != undefined){
		Permissoes.destroy({
			where: {
				operacoes: { [Op.in]: req.body.permissoes },
				colaborador: helper.verificarDecodificarPk(foundItem.codigo)
			} 
		})

		for(let i = 0; i < req.body.permissoes.length; i++){
			Permissoes.create({
				operacoes: req.body.permissoes[i],
				colaborador: helper.verificarDecodificarPk(foundItem.codigo)
			})
		}
	}

    
	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Colaborador ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Colaborador ${id} não foi encontrado ou algum dado não pôde ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do colaborador " + id
			});
		});
}

module.exports.delete = async function(req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});
	await Colaborador.destroy({ where: { codigo: { [Op.in]: list_ids } }})
	.then(num => {
		if (num > 0) {
			res.send({
				message: `Colaborador(s) ${id} removido(s).`
			});
		} else {
			res.send({
				message: `Colaborador(s) ${id} não encontrado(s)!`
			});
		}
	})
	.catch(err => {
		res.status(500).send({
			message: "Erro na remoção do(s) colaborador(s) " + id
		});
	});
}