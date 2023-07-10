const Op = require('sequelize').Op;
const Serie = require('../../models/vendas/serie');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
    try{
        var where = [];
        if (typeof params.texto !== 'undefined' && params.texto != '') {
            where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, nome: { [Op.like]: `%${params.texto}%` } } });
        }

        if (typeof params.filial !== 'undefined' && params.filial != '') {
            where.push({ [Op.and]: { filial: params.filial } });
        }
        
        let series = await Serie.findAll(helper.criaCondicaoLista(params, where));
        return series
        
    }catch(erro){
        throw erro
    }
}

module.exports.details = async function(params) {
	const serie = await Serie.findOne({ where: { codigo: params.codigo }});
    return serie
}

module.exports.create = async function(serie) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		serie.data_cadastro = data
        serie.padrao_producao = (typeof serie.padrao_producao === 'undefined') ? "" : serie.padrao_producao;
        serie.padrao_venda = (typeof serie.padrao_producao === 'undefined') ? "" : serie.padrao_producao;
        serie.padrao_compra = (typeof serie.padrao_producao === 'undefined') ? "" : serie.padrao_producao;

		const seriesSalvo = await serie.create(serie)
		
        return await this.details(seriesSalvo);
    }catch(erro){
        throw erro
    }
}

module.exports.update = async function(serie) {
	try{
		const foundItem = await Serie.findOne({ where: { codigo: serie.codigo } });
		
		if (!foundItem) {
			throw `Serie ${id} não encontrada.`
		}

		delete serie.data_cadastro

		return await foundItem.update(serie)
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
	    await Serie.destroy({ where: { codigo: { [Op.in]: ids } }})
	}catch(erro){
		throw erro
	}
}