const Op = require('sequelize').Op;
const helper = require('../../utils/helper.util');
const Colaborador = require('../../models/vendas/colaborador');
const Permissoes = require('../../models/vendas/permissoes')
const Setor = require('../../models/compra/setor');
const SetorVendedor = require('../../models/compra/setores_vendedor');

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		let txt = params.texto
		
		if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
			where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
		}else{
			where = helper.buscaTexto(txt, ['nome', 'apelido'])
		}
		//where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, id_interna: { [Op.like]: `%${params.texto}%` }, cod_externo: { [Op.like]: `%${params.texto}%` } } });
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
	}
	
	return colaborador
}