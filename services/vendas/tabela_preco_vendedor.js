const Op = require('sequelize').Op;
const TabelaPrecoVendedor = require('../../models/vendas/tabela_preco_vendedor');
const TabelaPreco = require('../../models/compra/tabela_preco');
const Colaborador = require('../../models/vendas/colaborador');
const helper = require('../../utils/helper.util');

module.exports.list = async function (params) {

	const vendedor = await Colaborador.findOne({
		where: {
			codigo: helper.verificarDecodificarPk(params.vendedor)
		}
	})

	const obj = {
		vendedor: vendedor,
		tabelas: []
	};

	var where = [];
	where.ativo = "S";

	if (vendedor.supervisor == 'S') {

		var tabelas = await TabelaPreco.findAll({ where });

		for (let i = 0; i < tabelas.length; i++) {
			obj.tabelas.push(tabelas[i]);
		}

	} else {
		if (typeof params.vendedor !== 'undefined' && params.vendedor != '') {
			where.push({
				[Op.or]: {
					vendedor: helper.verificarDecodificarPk(params.vendedor)
				}
			});
		}

		var tabelas = await TabelaPrecoVendedor.findAll({
			where: where,
			include: TabelaPreco
		});

		for (let i = 0; i < tabelas.length; i++) {
			obj.tabelas.push(tabelas[i].tab_preco);
		}
	}

	return obj;
}