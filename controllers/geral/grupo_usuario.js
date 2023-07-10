const Op = require('sequelize').Op;
const GrupoUsuario = require('../../models/geral/grupo_usuario');
const PermissoesGrupoUsuario = require('../../models/vendas/permissoes_grupo_usuario');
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
		where.push({ [Op.or]: { 
			ID: { [Op.like]: `%${helper.verificarDecodificarPk(req.query.texto)}%` }, 
			descricao: { [Op.like]: `%${req.query.texto}%` } 
		} });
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

	let grupos_usuario = null;
	if (limit == -1)
		grupos_usuario = await GrupoUsuario.findAll({ where: where, order: [[campo, ordem]] });
	else
		grupos_usuario = await GrupoUsuario.findAll({ where: where, offset: offset, limit: limit, order: [[campo, ordem]] });

	const grupos_usuario_count = await GrupoUsuario.count({ where });
	res.json({ "total": grupos_usuario_count, "data": grupos_usuario });
}

module.exports.read = async function (req, res) {
	const grupo_usuario = await GrupoUsuario.findOne({ where: { codigo: helper.verificarDecodificarPk(req.params.id) }, include: PermissoesGrupoUsuario, subQuery: true });
	res.json(grupo_usuario);
}

module.exports.create = async function (req, res) {
	let data_cadastro = new Date();
	req.body.data_cadastro = data_cadastro.toISOString().split('T')[0];
	const grupo_usuario = await GrupoUsuario.create(req.body);

	for(let i = 0; i < req.body.permissoes.length; i++){
		PermissoesGrupoUsuario.create({
			operacoes: req.body.permissoes[i],
			grupo_usuario_id: helper.verificarDecodificarPk(grupo_usuario.codigo)
		})
	}

	res.json(grupo_usuario);
}

module.exports.update = async function (req, res) {
	const id = req.params.id;

	const foundItem = await GrupoUsuario.findOne({ where: { codigo: helper.verificarDecodificarPk(id) } });
	if (!foundItem) {
		res.send({
			message: `Grupo de usuário ${id} não encontrado.`
		});
	}

	if(req.body.permissoes != undefined){
		PermissoesGrupoUsuario.destroy({
			where: {
				operacoes: { [Op.in]: req.body.permissoes },
				grupo_usuario_id: helper.verificarDecodificarPk(foundItem.codigo)
			} 
		})
	
		for(let i = 0; i < req.body.permissoes.length; i++){
			PermissoesGrupoUsuario.create({
				operacoes: req.body.permissoes[i],
				grupo_usuario_id: helper.verificarDecodificarPk(foundItem.codigo)
			})
		}
	}


	await foundItem.update(req.body)
		.then(num => {
			if (num) {
				res.send({
					message: `Grupo de usuário ${id} atualizado.`
				});
			} else {
				res.send({
					message: `Grupo de usuário ${id} não foi encontrado ou algum dado n�o p�de ser alterado!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na atualização do grupo de usuário " + id
			});
		});
}

module.exports.delete = async function (req, res) {
	const id = req.params.id;
	var list_ids = [];

	id.split(',').forEach(function (value) {
		list_ids.push(helper.verificarDecodificarPk(value));
	});

	await GrupoUsuario.destroy({ where: { codigo: { [Op.in]: list_ids } } })
		.then(num => {
			if (num > 0) {
				res.send({
					message: `Grupo(s) de usuário ${id} removido(s).`
				});
			} else {
				res.send({
					message: `Grupo(s) de usuário ${id} não encontrado(s)!`
				});
			}
		})
		.catch(err => {
			res.status(500).send({
				message: "Erro na remoção do(s) grupo(s) de usuário " + id
			});
		});
}