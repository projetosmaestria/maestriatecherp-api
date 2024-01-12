const Op = require('sequelize').Op;
const Grade = require('../../models/geral/grade');
const Produto = require('../../models/compra/produto');
const helper = require('../../utils/helper.util');

module.exports.details = async function (params) {
	try {
		let grade = await Grade.findOne({ where: { codigo: params.codigo } });

		return grade
	} catch (erro) {
		throw erro
	}
}

module.exports.create = async function (grade) {
	try {
		let datetime = new Date().toISOString().split('T')
		let data = datetime[0];

		grade.aplicacao = (grade.informacao_html != "") ? grade.informacao_html : "";
		grade.subgrupo_id = (grade.subgrupo_id != "") ? grade.subgrupo_id : 0;
		grade.categoria_id = (grade.categoria_id != "") ? grade.categoria_id : 0;
		grade.marca_id = (grade.marca_id != "") ? grade.marca_id : 0;
		grade.data_cadastro = data;

		var custo_medio = grade.custo_medio.replace('.', '');
		grade.custo_medio = parseFloat(custo_medio.replace(',', '.'));
		var peso = grade.peso.replace('.', '');
		grade.peso = parseFloat(peso.replace(',', '.'));

		console.log(grade)

		const gradeSalvo = await Grade.create(grade);

		var produto = grade;

		grade.itens_grade.forEach(async c => {
			console.log(c)

			const produtoSalvo = await Produto.create(produto)
				.then(async result => {

					return await result.dataValues;
				})
				.catch(err => {
					throw err
				});
		})
		return false;

		return await this.details(gradeSalvo);
	} catch (erro) {
		throw erro
	}
}

module.exports.update = async function (grade) {
	try {
		const foundItem = await Grade.findOne({ where: { codigo: grade.codigo } });

		if (!foundItem) {
			throw `Grade ${id} não encontrada.`
		}

		return await foundItem.update(grade)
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
		await Grade.destroy({ where: { codigo: { [Op.in]: ids } } })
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