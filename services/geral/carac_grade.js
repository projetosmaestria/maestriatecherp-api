const Op = require('sequelize').Op;
const CaracGrade = require('../../models/geral/carac_grade');
const helper = require('../../utils/helper.util');

module.exports.list = async function (params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({
			[Op.or]: {
				codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` },
				descricao: { [Op.like]: `%${params.texto}%` },
			}
		});
	}

	return await CaracGrade.findAll(helper.criaCondicaoLista(params, where));
}

module.exports.details = async function (params) {
	try {
		let carac_grade = await CaracGrade.findOne({ where: { codigo: params.codigo } });

		return carac_grade
	} catch (erro) {
		throw erro
	}
}

module.exports.create = async function (carac_grade) {
	try {
		const caracGradeSalvo = await carac_grade.create(carac_grade)

		carac_grade.codigo = caracGradeSalvo.codigo

		return await this.details(caracGradeSalvo);
	} catch (erro) {
		throw erro
	}
}

module.exports.update = async function (carac_grade) {
	try {
		const foundItem = await CaracGrade.findOne({ where: { codigo: carac_grade.codigo } });

		if (!foundItem) {
			throw `Característica da grade ${id} não encontrada.`
		}

		return await foundItem.update(carac_grade)
			.then(async result => {
				return await result.dataValues;
			})
			.catch(err => {
				throw err
			});
	} catch (erro) {
		throw erro
	}
}

module.exports.delete = async function (ids) {
	try {
		await CaracGrade.destroy({ where: { codigo: { [Op.in]: ids } } })
			.then(result => {
				return result
			})
			.catch(err => {
				throw err
			})
	} catch (erro) {
		throw erro
	}
}