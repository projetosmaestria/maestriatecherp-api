const Op = require('sequelize').Op;
const helper = require('../../utils/helper.util');
const Colaborador = require('../../models/vendas/colaborador');
const Permissoes = require('../../models/vendas/permissoes')
const Setor = require('../../models/compra/setor');
const SetorVendedor = require('../../models/compra/setores_vendedor');
const TipoPedido = require('../../models/vendas/tipo_pedido');
const CentroCusto = require('../../models/financeiro/centro_custo');

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		let txt = params.texto
		
		if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
			where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
		}else{
			where = helper.buscaTexto(txt, ['nome', 'apelido', 'telefone', 'celular', 'cpf', 'rg'])
		}
	}

	if (typeof params.tipo !== 'undefined' && params.tipo != '') {
		where.push({ tipo: params.tipo });
	}

	// Filtra os colaboradores pelo código do departamento
	if (typeof params.departamento_id !== 'undefined' && params.departamento_id != '') {
		where.push({ departamento_id: params.departamento_id });
	}
	
	let total = await Colaborador.count({ where: { ativo: 'S' } })
    let colaboradores = await Colaborador.findAll(helper.criaCondicaoLista(params, where));
	
	return {total, data: colaboradores}
}

module.exports.details = async function(params) {
	let colaborador = await Colaborador.findOne({ where: { codigo: params.codigo }});

	if(colaborador != null){
		colaborador = colaborador.dataValues

		const permissoes = await Permissoes.findAll({where: {colaborador: colaborador.codigo}})
		colaborador.permissoes = []
		for(let i = 0; i < permissoes.length; i++){
			colaborador.permissoes.push(permissoes[i].dataValues)
		}

        let setVend = await SetorVendedor.findAll({ where: {vendedor: colaborador.codigo }})
		colaborador.setores = []
        for(let i = 0; i < setVend.length; i++){
            let setor = await Setor.findOne({ where: {codigo: setVend[i].dataValues.setor, ativo: 'S'}})
			setor = setor.dataValues
			setor.padrao = setVend[i].dataValues.padrao
			colaborador.setores.push(setor)
		}

		if (colaborador.tipo_pedido != 0 && colaborador.tipo_pedido != null) {
			let tipo_pedido = await TipoPedido.findOne({ where: { codigo: colaborador.tipo_pedido } })
			colaborador.tipo_pedido_model = tipo_pedido.dataValues;
		}

		if (colaborador.centro_custo != 0) {
			let centro_custo = await CentroCusto.findOne({ where: { codigo: colaborador.centro_custo } })
			colaborador.centro_custo_model = centro_custo.dataValues;
		}
	}
	
	return colaborador
}