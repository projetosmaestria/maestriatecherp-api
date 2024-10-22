const Op = require('sequelize').Op;
const Subregiao = require('../../models/geral/subregiao');
const Regiao = require('../../models/geral/regiao');
const Cidade = require('../../models/geral/subregiao_cidades');
const Vendedor = require('../../models/vendas/colaborador');
const helper = require('../../utils/helper.util');

async function Cidades(subregiao) {
	let cidades = await Cidade.findAll({ where: { subregiao_id: subregiao.codigo }})
	
	// remove cidades antigas
	if (cidades)
	{
		for(let x = 0; x < cidades.length; x++)
		{
			let cidade = cidades[x].dataValues
			let encontrou = false
			for(let y = 0; y < subregiao.cidades.length; y++)
			{
				let cidade_forn = subregiao.cidades[y]

				if( cidade.ibge == cidade_forn.ibge )
				{
					encontrou = true
					break;
				}
			}

			if(!encontrou)
				await Cidade.destroy({ where: { id: cidade.id } })
			
		}
	}
	
	// insere novas
	if(subregiao.cidades)
		for(let i = 0; i < subregiao.cidades.length; i++)
		{
			let cidade_forn = subregiao.cidades[i]
			cidade_forn.subregiao_id = subregiao.codigo
			
			if(! await Cidade.findOne({ where: {
				subregiao_id: cidade_forn.subregiao_id,
				ibge: cidade_forn.ibge
			}}))
			{
				await Cidade.create(cidade_forn)
			}
		}
}

module.exports.list = async function(params) {
	var where = [];

	if (typeof params.texto !== 'undefined' && params.texto != '') {
		let txt = params.texto
		if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
			where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
		}else{
			where = helper.buscaTexto(txt, ['codigo', 'nome'])
		}
	}

    let subregioes = await Subregiao.findAll(helper.criaCondicaoLista(params, where))
    for(let i = 0; i < subregioes.length; i++)
    {
        subregioes[i] = subregioes[i].dataValues
        subregioes[i].regiao = await Regiao.findOne({ where: {codigo: subregioes[i].regiao_id}})
		subregioes[i].cidades = await Cidade.findAll({ where: {subregiao_id: subregioes[i].codigo}})
		subregioes[i].vendedor = await Vendedor.findOne({ where: {codigo: subregioes[i].vendedor_id, ativo: 'S'}})
    }

	return {
        total: await Subregiao.count({ where }),
        data: subregioes
    }
}

module.exports.details = async function(params) {
	try{
		let subregiao = await Subregiao.findOne({ where: { codigo: params.codigo }});
		if(subregiao != null){
			subregiao = subregiao.dataValues
			subregiao.regiao = await Regiao.findOne({ where: {codigo: subregiao.regiao_id}})
			subregiao.cidades = await Cidade.findAll({ where: {subregiao_id: subregiao.codigo}})
			subregiao.vendedor = await Vendedor.findOne({ where: {codigo: subregiao.vendedor_id, ativo: 'S'}})
		}
		return subregiao
	}catch(erro){
		throw erro
	}
}

module.exports.create = async function(subregiao) {
	try{
		const subregiaoSalva = await Subregiao.create(subregiao)
		
		subregiao.codigo = subregiaoSalva.codigo
		
		await Cidades(subregiao)

		return await this.details(subregiao);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(subregiao) {
	// try{
		const foundItem = await Subregiao.findOne({ where: { codigo: subregiao.codigo } });
		
		if (!foundItem) {
			throw `Subregião ${id} não encontrado.`
		}
		
		await Cidades(subregiao)

		return await foundItem.update(subregiao)
			.then(async result => {
				return await result.dataValues;
			})
			.catch(err => {
				throw err
			});
	// }catch(erro){
	// 	throw erro
	// }
}

module.exports.delete = async function(ids) {
	try{
	    await Subregiao.destroy({ where: { codigo: { [Op.in]: ids } }})
            .then(result => {
                return result
            })
            .catch(err => {
                throw err
            })
	}catch(erro){
		throw erro
	}
}