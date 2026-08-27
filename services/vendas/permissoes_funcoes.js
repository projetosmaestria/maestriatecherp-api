const Op = require('sequelize').Op;
const helper = require('../../utils/helper.util');
const PermissoesFuncoes = require('../../models/vendas/permissoes_funcoes');
const PermissoesItem = require('../../models/vendas/permissoes_item');
const PermissoesModulo = require('../../models/vendas/permissoes_modulo');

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

	const codigos = [...new Set(data.map(f => f.item_codigo))];

	// `permissoes_item.opcao` guarda o mesmo código de 3 dígitos de `item_codigo`, mas não é
	// uma chave única: o mesmo código se repete em módulos diferentes (ex.: "016 - Impressoras"
	// existe em 3 módulos). Ordenando por id e mantendo só a primeira ocorrência, a escolha fica
	// determinística, mas para códigos duplicados o módulo/tipo retornado é uma aproximação.
	const itens = await PermissoesItem.findAll({
		where: { opcao: { [Op.in]: codigos } },
		include: { model: PermissoesModulo, as: 'modulo' },
		order: [['id', 'asc']],
	});

	const itemPorCodigo = {};
	for (const item of itens) {
		if (!itemPorCodigo[item.opcao]) {
			itemPorCodigo[item.opcao] = item;
		}
	}

	data = data.map(funcao => {
		const item = itemPorCodigo[funcao.item_codigo];
		const composta = funcao.toJSON();
		composta.tipo = item ? item.tipo : null;
		composta.modulo = item && item.modulo ? { id: item.modulo.id, nome: item.modulo.nome } : null;
		return composta;
	});

	return { total, data }
}
