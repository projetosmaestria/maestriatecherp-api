const Op = require('sequelize').Op;
const CaracGrade = require('../../models/geral/carac_grade');
const helper = require('../../utils/helper.util');
const ItensCarac = require('../../models/geral/itens_carac');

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

	if (typeof params.id !== 'undefined' && params.id != '') {
		const id = params.id;
		var list_ids = [];

		id.split(',').forEach(function (value) {
			list_ids.push(helper.verificarDecodificarPk(value));
		});

		where.push({
			[Op.or]: {
				codigo: { [Op.in]: list_ids }
			}
		});
	}

	const where_rdy = helper.criaCondicaoLista(params, where);
	where_rdy.include = ItensCarac;
	where_rdy.subQuery = false;

	return await CaracGrade.findAll(where_rdy);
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