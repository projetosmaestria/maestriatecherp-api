const Op = require('sequelize').Op;
const TipoOS = require('../../models/vendas/tipo_os');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
	try{
		var where = [];
		if (typeof params.texto !== 'undefined' && params.texto != '') {
			let txt = params.texto
			if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
				where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
			}else{
				// Busca pela descrição (ou pelo código, quando é número)
				where = /^\d+$/.test(txt.trim()) ? [{ [Op.or]: [{ codigo: Number(txt) }, { descricao: { [Op.like]: `%${txt}%` } }] }] : helper.buscaTexto(txt, ['descricao'])
			}
			//where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, id_interna: { [Op.like]: `%${params.texto}%` }, cod_externo: { [Op.like]: `%${params.texto}%` } } });
		}
		
		let tipo_os = await TipoOS.findAll(helper.criaCondicaoLista(params, where));
		
		for(let i = 0; i < tipo_os.length; i++){
			tipo_os[i] = tipo_os[i].dataValues
		}

		return tipo_os
	}catch(erro){
		throw erro
	}
}

module.exports.details = async function(params) {
	try{
		let tipo_os = await TipoOS.findOne({ where: { codigo: params.codigo }});
		if(tipo_os != null)
			tipo_os = tipo_os.dataValues

		return tipo_os
	}catch(erro){
		throw erro
	}
}

module.exports.create = async function(tipo_os) {
	try{
    	let datetime = new Date().toISOString().replace('T', ' ').split('.')[0]
		
		tipo_os.data_cadastro = datetime
		const pedidoSalvo = await TipoOS.create(tipo_os).catch(erro=>{
			console.log(erro)
		})
		
		return await this.details(pedidoSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(tipo_os) {
	try{
		const foundItem = await TipoOS.findOne({ where: { codigo: tipo_os.codigo } });
		
		if (!foundItem) {
			throw `Tipo de Orçamento ${id} não encontrado.`
		}
		
		return await foundItem.update(tipo_os)
			.then(async result => {
				return await result.dataValues;
			})
			.catch(err => {
				throw err
			});
	}catch(erro){
		throw erro
	}
}

module.exports.delete = async function(ids) {
	try{
	await TipoOS.destroy({ where: { codigo: { [Op.in]: ids } }})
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