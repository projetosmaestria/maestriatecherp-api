// Lista simples de séries (GET /serie). O cadastro fica em services/vendas/serie_cadastro.js.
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
