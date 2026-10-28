const Sequelize = require('sequelize');
const Op = Sequelize.Op;
const Atividade = require('../../models/parametro/atividade');
const helper = require('../../utils/helper.util');

module.exports.index = async function (req, res) {
	try{
		const params = req.query
		let where = []
		if (params.texto) {
			// CNAE pode ser digitado com ou sem pontuação (ex.: 4744-0/99 ou 4744099)
			const termo = String(params.texto).trim()
			where.push({ [Op.or]: [
				{ nome: { [Op.like]: `%${termo}%` } },
				{ cnae: { [Op.like]: `%${termo}%` } },
				Sequelize.where(Sequelize.fn('REPLACE', Sequelize.fn('REPLACE', Sequelize.col('CNAE'), '-', ''), '/', ''), { [Op.like]: `%${termo.replace(/[^0-9]/g, '') || termo}%` }),
			]})
		}
		const condicao = helper.criaCondicaoLista({ ...params, ativo: undefined }, where, 'nome')
		const total = await Atividade.count({ where: condicao.where })
		const atvidades = await Atividade.findAll(condicao)
		res.json({ "total": total, "data": atvidades })
	}catch(erro){
		console.log(erro)
		res.status(500).send(erro)
	}
}

module.exports.read = async function (req, res) {
	try{
		if(req.params.id != undefined && req.params.id != 0)
			res.json(
				await Atividade.findOne({ where: { codigo: req.params.id } })
			)
		else
			res.json()
	}catch(erro){
		res.status(500).send({erro})
	}
}