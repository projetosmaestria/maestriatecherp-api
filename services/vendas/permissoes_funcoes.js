const helper = require('../../utils/helper.util');
const PermissoesFuncoes = require('../../models/vendas/permissoes_funcoes');

module.exports.list = async function (params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where = helper.buscaTexto(params.texto, ['item_codigo', 'item_nome', 'item', 'item_idx'], where);
	}

	if (!params.ordem) {
		params.ordem = { campo: 'item_idx', ordem: 'asc' }
	}

	let data = await PermissoesFuncoes.findAll(helper.criaCondicaoLista(params, where));
	let total = await PermissoesFuncoes.count({ where });

	return { total, data }
}
