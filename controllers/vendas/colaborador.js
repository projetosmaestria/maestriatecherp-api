const Op = require('sequelize').Op;
const Colaborador = require('../../models/vendas/colaborador');
const Permissoes = require('../../models/vendas/permissoes')
const helper = require('../../utils/helper.util');
const auth = require('../auth');
const { createHash } = require('crypto');

const ColaboradoresService = require('../../services/vendas/colaboradores')

// Objetos simples (dataValues) não passam pelo toJSON do model: tira a senha antes de responder
function semSenha(colab) {
	if (!colab) return colab
	const dados = typeof colab.toJSON === 'function' ? colab.toJSON() : { ...colab }
	delete dados.senha
	return dados
}

module.exports.index = async function(req, res) {
	try{
		let params = req.query
		params.userId = req.userId
		
		const colab = await ColaboradoresService.list(params)
		res.json({ ...colab, data: (colab.data || []).map(semSenha) })
	}catch(erro){
		res.status(500).send({erro})
	}
}

module.exports.read = async function(req, res) {
	try{
		let colab = await ColaboradoresService.details({ codigo: helper.verificarDecodificarPk(req.params.id) })
		//colab = CodificaCampos(colab)
		res.json(semSenha(colab))
	}catch(erro){
		res.status(500).send({erro})
	}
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

	res.json(semSenha(colaborador));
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


	// Sincroniza permissões caso tenham sido enviadas na requisição
	if(req.body.permissoes != undefined){
		const codColab = helper.verificarDecodificarPk(foundItem.codigo);
		await Permissoes.destroy({
			where: {
				colaborador: codColab
			} 
		});

		for(let i = 0; i < req.body.permissoes.length; i++){
			await Permissoes.create({
				operacoes: String(req.body.permissoes[i]),
				colaborador: codColab
			});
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