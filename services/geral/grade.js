const Op = require('sequelize').Op;
const Grade = require('../../models/geral/grade');
const ItensGrade = require('../../models/geral/itens_grade');
const CaracteristicasGrade = require('../../models/geral/caracteristicas_grade');
const UnidGrade = require('../../models/geral/unid_grade');
const UnidProd = require('../../models/geral/unid_prod');
const CaracProd = require('../../models/geral/carac_prod');
const Produto = require('../../models/compra/produto');
const TabPrecoGrades = require('../../models/compra/tabela_preco_grades');
const TabPrecoProdutos = require('../../models/compra/tabela_precos_produtos');
const Grupo = require('../../models/geral/grupo');
const Subgrupo = require('../../models/geral/subgrupo');
const Marca = require('../../models/geral/marca');
const Categoria = require('../../models/geral/categoria');
const UnidadeMedida = require('../../models/compra/unidade_medida');
const TabelaPreco = require('../../models/compra/tabela_preco');
const ClassFiscal = require('../../models/geral/class_fiscal');
const Caracteristicas = require('../../models/geral/caracteristica');
const helper = require('../../utils/helper.util');
const WapstoreService = require('../../services/integracao/wapstore')
const Pendencia = require('../../models/integracao/pendencias');
const Projeto = require('../../models/geral/projeto');
const ProjetosAtividade = require('../../models/geral/projetos_atividade');

module.exports.list = async function (params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ 
			[Op.or]: { 
				codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, 
				descricao: { [Op.like]: `%${params.texto}%` }, 
				descr_reduz: { [Op.like]: `%${params.texto}%` },
				num_original: { [Op.like]: `%${params.texto}%` }
			} 
	});
	}

	let grades = await Grade.findAll(helper.criaCondicaoLista(params, where));

	grades.total = await Grade.count({ where });

	return grades
}

module.exports.details = async function (params) {
	try {
		let grade = await Grade.findOne({
			where: { codigo: params.codigo }, include: [
				{ model: Grupo, as: 'grupo' },
				{ model: Subgrupo, as: 'subgrupo' },
				{ model: Marca, as: 'marca' },
				{ model: Categoria, as: 'categoria' },
				{ model: UnidadeMedida, as: 'unidades' },
				{ model: TabelaPreco, as: 'tabelas' },
				{ model: ClassFiscal, as: 'class_fiscal' },
				{ model: Caracteristicas, as: 'caracteristicas' },
				{
					model: ItensGrade, as: 'itens_grade',
					include: [{ model: Produto, as: 'cad_prod', order: [['produto', 'asc']]}]
				},
				{ model: Projeto, as: 'projeto' },
				{ model: ProjetosAtividade, as: 'projeto_atividade' }
				//{ model: CaracGrade, as: 'carac_grade' }
			]
		});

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
		grade.id_projeto = (grade.id_projeto != "") ? grade.id_projeto : 0;
		grade.id_atividade = (grade.id_atividade != "") ? grade.id_atividade : 0;
		grade.data_cadastro = data;
		grade.data_recad = data;
		grade.data_lancamento = data;

		var custo_medio = (grade.custo_medio != "") ? grade.custo_medio.replace('.', '') : '0';
		grade.custo_medio = parseFloat(custo_medio.replace(',', '.'));
		var peso = (grade.peso != "") ? grade.peso.replace('.', '') : '0';
		grade.peso = parseFloat(peso.replace(',', '.'));
		var ult_custo = (grade.ult_custo != "") ? grade.ult_custo.replace('.', '') : '0';
		grade.ult_custo = parseFloat(ult_custo.replace(',', '.'));

		const gradeSalvo = await Grade.create(grade);

		var produto = grade;
		produto.class_fiscal = grade.class_fiscal_id;
		produto.grade = gradeSalvo.codigo;
		
		if (grade.hasOwnProperty('produtos')) {
			grade.produtos.forEach(async p => {

				produto.num_fabricante = p.cod_barras;
				if(!produto.num_fabricante){
					produto.num_fabricante = produto.num_original
				}

				var prod_peso = (p.peso != "" && p.peso != undefined) ? p.peso.replace('.', '') : '0';
				produto.peso = parseFloat(prod_peso.replace(',', '.'));
				produto.descricao = grade.num_original + ' - ' + p.itens_grade[0].valor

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

				if (grade.hasOwnProperty('caracteristicas_grade')) {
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
				}

				if (grade.hasOwnProperty('unid_grade')) {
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
				}

				if (grade.hasOwnProperty('tabprecos')) {
					grade.tabprecos.forEach(async t => {
						t.produto = produtoSalvo.codigo;
						var preco = (t.preco != "") ? t.preco.toString().replace('.', '') : '0';
						t.preco = parseFloat(preco.replace(',', '.'));
						const TabPrecoProdutosSalvo = await TabPrecoProdutos.create(t)
							.then(async result => {

								return await result.dataValues;
							})
							.catch(err => {
								throw err
							});
					});
				}

			})
		}

		if (grade.hasOwnProperty('caracteristicas_grade')) {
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
		}

		if (grade.hasOwnProperty('unid_grade')) {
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
		}

		if (grade.hasOwnProperty('tabprecos')) {
			grade.tabprecos.forEach(async t => {
				t.grade = gradeSalvo.codigo;
				var preco = (t.preco != "") ? t.preco.replace('.', '') : '0';
				t.preco = parseFloat(preco.replace(',', '.'));
				const TabPrecoGradesSalvo = await TabPrecoGrades.create(t)
					.then(async result => {

						return await result.dataValues;
					})
					.catch(err => {
						throw err
					});
			});
		}

		return gradeSalvo
		//return await this.details(gradeSalvo);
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

		if (typeof grade.custo_medio !== 'undefined') {
			var custo_medio = (grade.custo_medio != "") ? grade.custo_medio.replace('.', '') : '0';
			grade.custo_medio = parseFloat(custo_medio.replace(',', '.'));
			grade.custo_medio = parseFloat(custo_medio.replace(',', '.'));
			var peso = (grade.peso != "") ? grade.peso.replace('.', '') : '0';
			grade.peso = parseFloat(peso.replace(',', '.'));
			var ult_custo = (grade.ult_custo != "") ? grade.ult_custo.replace('.', '') : '0';
			grade.ult_custo = parseFloat(ult_custo.replace(',', '.'));
		}

		if(!grade.subgrupo_id) grade.subgrupo_id = 0
		if(!grade.marca_id) grade.marca_id = 0
		if(!grade.categoria_id) grade.categoria_id = 0

		console.log(grade)
		return await foundItem.update(grade)
			.then(async result => {

				if (grade.hasOwnProperty('produtos')) {
					grade.produtos.forEach(async p => {

						var produto = {};
						produto.num_fabricante = p.cod_barras;
						if(produto.num_fabricante){
							produto.num_fabricante = produto.num_original
						}
						var prod_peso = (p.peso != "") ? p.peso.replace('.', '') : '0';
						produto.peso = parseFloat(prod_peso.replace(',', '.'));

						if (parseFloat(p.codigo) == 0) {
							var produto = grade;
							produto.codigo = null;
							produto.class_fiscal = grade.class_fiscal_id;
							produto.grade = gradeSalvo.codigo;
							const produtoSalvo = await Produto.create(produto)
								.then(async result => {

									p.itens_grade.forEach(async c => {

										var itens_grade = {
											grade: grade.codigo,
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

							if (grade.hasOwnProperty('caracteristicas_grade')) {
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
							}

							if (grade.hasOwnProperty('unid_grade')) {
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
							}

							if (grade.hasOwnProperty('tabprecos')) {
								grade.tabprecos.forEach(async t => {
									t.produto = produtoSalvo.codigo;
									var preco = (t.preco != "") ? t.preco.toString().replace('.', '') : '0';
									t.preco = parseFloat(preco.replace(',', '.'));
									const TabPrecoProdutosSalvo = await TabPrecoProdutos.create(t)
										.then(async result => {
											return await result.dataValues;
										})
										.catch(err => {
											throw err
										});
								});
							}

						} else {
							const foundItem = await Produto.findOne({ where: { codigo: p.codigo } });
							if (foundItem) {
								await foundItem.update(produto)
									.then(async result => {
										return await result.dataValues;
									})
									.catch(err => {
										throw err
									});

								if (grade.hasOwnProperty('caracteristicas_grade')) {
									grade.caracteristicas_grade.forEach(async c => {

										const foundItemCarac = await CaracProd.findOne({ where: { produto: p.codigo, carac: c.carac } });

										if (foundItemCarac) {
											await foundItemCarac.update(c)
												.then(async result => {
													return await result.dataValues;
												})
												.catch(err => {
													throw err
												});
										} else {
											c.produto = p.codigo;
											await CaracProd.create(c)
												.then(async result => {
													return await result.dataValues;
												})
												.catch(err => {
													throw err
												});
                                        }
									});
								}

								if (grade.hasOwnProperty('unid_grade')) {
									var aux_unid_prod = [];
									grade.unid_grade.forEach(async u => {

										aux_unid_prod.push(u.codunid);
										const foundItemUnid = await UnidProd.findOne({ where: { produto: p.codigo, codunid: u.codunid } });

										var fator_val = (u.fator_val != "") ? u.fator_val.toString().replace('.', '') : '0';
										u.fator_val = parseFloat(fator_val.replace(',', '.'));
										var fator_qtde = (u.fator_qtde != "") ? u.fator_qtde.toString().replace('.', '') : '0';
										u.fator_qtde = parseFloat(fator_qtde.replace(',', '.'));

										if (foundItemUnid) {
											await foundItemUnid.update(u)
												.then(async result => {
													return await result.dataValues;
												})
												.catch(err => {
													throw err
												});
										} else {
											u.produto = p.codigo;
											await UnidProd.create(u)
												.then(async result => {
													return await result.dataValues;
												})
												.catch(err => {
													throw err
												});
                                        }
									});
									await UnidProd.destroy({ where: { produto: p.codigo, codunid: { [Op.notIn]: aux_unid_prod } } })
										.then(result => {
											return result
										})
										.catch(err => {
											throw err
										})
								}

								if (grade.hasOwnProperty('tabprecos')) {
									grade.tabprecos.forEach(async t => {
										var preco = (t.preco != "") ? t.preco.toString().replace('.', '') : '0';
										t.preco = parseFloat(preco.replace(',', '.'));

										const foundItemTab = await TabPrecoProdutos.findOne({ where: { tabela: t.tabela, produto: p.codigo } });
										if (foundItemTab) {
											await foundItemTab.update(t)
												.then(async result => {
													return await result.dataValues;
												})
												.catch(err => {
													throw err
												});
										} else {
											t.produto = p.codigo;
											await TabPrecoProdutos.create(t)
												.then(async result => {
													return await result.dataValues;
												})
												.catch(err => {
													throw err
												});
                                        }
									});
								}
							}
                        }

					})
				}

				if (grade.hasOwnProperty('unid_grade')) {

					var aux_unid_grade = [];
					grade.unid_grade.forEach(async u => {

						aux_unid_grade.push(u.codunid);

						const foundItem = await UnidGrade.findOne({ where: { grade: grade.codigo, codunid: u.codunid } });
						
						var fator_val = (u.fator_val != "") ? u.fator_val.toString().replace('.', '') : '0';
						u.fator_val = parseFloat(fator_val.replace(',', '.'));
						var fator_qtde = (u.fator_qtde != "") ? u.fator_qtde.toString().replace('.', '') : '0';
						u.fator_qtde = parseFloat(fator_qtde.replace(',', '.'));

						if (foundItem) {
							await foundItem.update(u)
								.then(async result => {
									return await result.dataValues;
								})
								.catch(err => {
									throw err
								});
						} else {
							u.grade = grade.codigo;
							await UnidGrade.create(u)
								.then(async result => {
									return await result.dataValues;
								})
								.catch(err => {
									throw err
								});
                        }
					});

					await UnidGrade.destroy({ where: { grade: grade.codigo, codunid: { [Op.notIn]: aux_unid_grade } } })
						.then(result => {
							return result
						})
						.catch(err => {
							throw err
						})
				}

				if (grade.hasOwnProperty('caracteristicas_grade')) {
					grade.caracteristicas_grade.forEach(async c => {

						var caracteristicas_grade = {
							valor: c.valor
						};
						const foundItem = await CaracteristicasGrade.findOne({ where: { grade_id: grade.codigo, carac: c.carac } });

						if (foundItem) {
							await foundItem.update(caracteristicas_grade)
								.then(async result => {
									return await result.dataValues;
								})
								.catch(err => {
									throw err
								});
						} else {
							caracteristicas_grade.grade = grade.codigo;
							await CaracteristicasGrade.create(caracteristicas_grade)
								.then(async result => {
									return await result.dataValues;
								})
								.catch(err => {
									throw err
								});
                        }
					});
				}

				if (grade.hasOwnProperty('tabprecos')) {
					grade.tabprecos.forEach(async t => {
						var preco = (t.preco != "") ? t.preco.replace('.', '') : '0';
						t.preco = parseFloat(preco.replace(',', '.'));

						const foundItem = await TabPrecoGrades.findOne({ where: { tabela: t.tabela, grade: grade.codigo } });

						if (foundItem) {
							await foundItem.update(t)
								.then(async result => {
									return await result.dataValues;
								})
								.catch(err => {
									throw err
								});
						} else {
							await TabPrecoGrades.create(t)
								.then(async result => {
									return await result.dataValues;
								})
								.catch(err => {
									throw err
								});
                        }
					});
				}

				if (result.dataValues.integrar_wapstore == "S") {
					await CriarPendenciaWapstore(result.dataValues);
				}

				return await result.dataValues;
			})
			.catch(err => {
				throw err
			});
	} catch (erro) {
		throw erro
	}
}

async function CriarPendenciaWapstore(grade) {
	let integracao_wapstore = await WapstoreService.list({ ativo: 'S' });
	for (let i = 0; i < integracao_wapstore.length; i++) {

		if (integracao_wapstore[i].dataValues.integrar_grade == "S") {
			var pendencia = {
				api: 'WAPSTORE',
				objeto: 'GRADE',
				id_objeto: grade.codigo,
				prioridade: 5,
				empresa_id: integracao_wapstore[i].dataValues.empresa_id,
				tabela_preco_id: 0
			};

			await Pendencia.create(pendencia);

		}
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