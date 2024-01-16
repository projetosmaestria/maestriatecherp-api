const Op = require('sequelize').Op;
const Grade = require('../../models/geral/grade');
const ItensGrade = require('../../models/geral/itens_grade');
const CaracteristicasGrade = require('../../models/geral/caracteristicas_grade');
const UnidGrade = require('../../models/geral/unid_grade');
const UnidProd = require('../../models/geral/unid_prod');
const CaracProd = require('../../models/geral/carac_prod');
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
		grade.data_recad = data;
		grade.data_lancamento = data;

		console.log(grade)
		var custo_medio = (grade.custo_medio != "") ? grade.custo_medio.replace('.', '') : '0';
		grade.custo_medio = parseFloat(custo_medio.replace(',', '.'));
		var peso = (grade.peso != "") ? grade.peso.replace('.', '') : '0';
		grade.peso = parseFloat(peso.replace(',', '.'));
		var ult_custo = (grade.ult_custo != "") ? grade.ult_custo.replace('.', '') : '0';
		grade.ult_custo = parseFloat(ult_custo.replace(',', '.'));

		console.log(grade)
		const gradeSalvo = await Grade.create(grade);

		var produto = grade;
		produto.class_fiscal = grade.class_fiscal_id;
		produto.grade = gradeSalvo.codigo;

		grade.produtos.forEach(async p => {

			produto.num_fabricante = p.cod_barras;
			var prod_peso = (p.peso != "") ? p.peso.replace('.', '') : '0';
			produto.peso = parseFloat(prod_peso.replace(',', '.'));

			const produtoSalvo = await Produto.create(produto)
				.then(async result => {

					p.itens_grade.forEach(async c => {

						var itens_grade = {
							grade: gradeSalvo.codigo,
							produto: result.codigo,
							carac: c.carac,
							valor: c.valor
						};

						const itensGradeSalvo = await ItensGrade.create(itens_grade)
							.then(async result => {

								return await result.dataValues;
							})
							.catch(err => {
								throw err
							});

					})

					return await result.dataValues;
				})
				.catch(err => {
					throw err
				});

			grade.caracteristicas_grade.forEach(async c => {

				var carac_prod = {
					produto: produtoSalvo.codigo,
					carac: c.carac,
					valor: c.valor
				};

				const caracProdSalvo = await CaracProd.create(carac_prod)
					.then(async result => {

						return await result.dataValues;
					})
					.catch(err => {
						throw err
					});
			});

			grade.unid_grade.forEach(async u => {
				u.produto = produtoSalvo.codigo;
				const unidProdSalvo = await UnidProd.create(u)
					.then(async result => {

						return await result.dataValues;
					})
					.catch(err => {
						throw err
					});
			});
			
		})

		grade.caracteristicas_grade.forEach(async c => {

			var caracteristicas_grade = {
				grade_id: gradeSalvo.codigo,
				carac: c.carac,
				valor: c.valor
			};

			const caracteristicasGradeSalvo = await CaracteristicasGrade.create(caracteristicas_grade)
				.then(async result => {

					return await result.dataValues;
				})
				.catch(err => {
					throw err
				});
		});

		grade.unid_grade.forEach(async u => {
			u.grade = gradeSalvo.codigo;
			var fator_val = (u.fator_val != "") ? u.fator_val.replace('.', '') : '0';
			u.fator_val = parseFloat(fator_val.replace(',', '.'));
			var fator_qtde = (u.fator_qtde != "") ? u.fator_qtde.replace('.', '') : '0';
			u.fator_qtde = parseFloat(fator_qtde.replace(',', '.'));
			const unidGradeSalvo = await UnidGrade.create(u)
				.then(async result => {

					return await result.dataValues;
				})
				.catch(err => {
					throw err
				});
		});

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