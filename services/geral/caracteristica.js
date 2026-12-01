const Op = require('sequelize').Op;
const Caracteristica = require('../../models/geral/caracteristica');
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
	//where_rdy.include = ItensCarac;
	//where_rdy.subQuery = false;

	return await Caracteristica.findAll(where_rdy);
}

module.exports.details = async function (params) {
	try {
		let caracteristica = await Caracteristica.findOne({ where: { codigo: params.codigo } });

		return caracteristica
	} catch (erro) {
		throw erro
	}
}

module.exports.create = async function (caracteristica) {
	try {
		const caracteristicaSalvo = await caracteristica.create(caracteristica)

		caracteristica.codigo = caracteristicaSalvo.codigo

		return await this.details(caracteristicaSalvo);
	} catch (erro) {
		throw erro
	}
}

module.exports.update = async function (caracteristica) {
	try {
		const foundItem = await Caracteristica.findOne({ where: { codigo: caracteristica.codigo } });

		if (!foundItem) {
			throw `Característica ${id} não encontrada.`
		}

		return await foundItem.update(caracteristica)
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
		await Caracteristica.destroy({ where: { codigo: { [Op.in]: ids } } })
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