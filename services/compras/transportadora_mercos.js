const Op = require('sequelize').Op;
const TransportadoraMercos = require('../../models/compra/transportadora_mercos');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
    // try{
        var where = [{ [Op.and]: { fornecedor_id: params.fornecedor_id }}];

        if (typeof params.texto !== 'undefined' && params.texto != '') {
            let txt = params.texto
            if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
                where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
            }else{
                where = helper.buscaTexto(txt, ['nome'])
            }
        }
        
        let total = await Fornecedor.count({where: { fornecedor_id: params.fornecedor_id }});
        let transportadora = await TransportadoraMercos.findAll(helper.criaCondicaoLista(params, where));
        
        return {total, data: transportadora}
        
    // }catch(erro){
    //     throw erro
    // }
}

module.exports.details = async function(params) {
	const transportadora = await TransportadoraMercos.findOne({ where: { codigo: params.codigo, fornecedor_id: params.fornecedor_id }});

    return transportadora
}

module.exports.create = async function(transportadora) {
	// try{
		const transportadoraSalva = await TransportadoraMercos.create(transportadora)
		
        return await this.details(transportadoraSalva);
    // }catch(erro){
    //     throw erro
    // }
}

module.exports.update = async function(transportadora) {
	// try{
		const foundItem = await TransportadoraMercos.findOne({ where: { codigo: transportadora.codigo, fornecedor_id: transportadora.fornecedor_id } });
		
		if (!foundItem) {
			throw `Transportadora Mercos ${id} não encontrada.`
		}

		return await foundItem.update(transportadora)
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
	    await TransportadoraMercos.destroy({ where: { codigo: { [Op.in]: ids } }})
            .then(result => {
                return result
            })
            .catch(erro => {
                throw erro
            })
	}catch(erro){
		throw erro
	}
}