const Op = require('sequelize').Op;
const Fornecedor = require('../../models/compra/fornecedor');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
    try{
        var where = [];
        if (typeof params.texto !== 'undefined' && params.texto != '') {
            let txt = params.texto
            if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
                where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
            }else{
                where = helper.buscaTexto(txt, ['razao_social', 'nome_fantasia', 'cnpj'])
            }
        }

        where_cnt = []
        if (typeof params.ativ_empr !== 'undefined' && params.ativ_empr != '') {
            where.push({ ativ_empr: `${params.ativ_empr}` });
            where_cnt.push({ ativ_empr: `${params.ativ_empr}` });
        }
        
        let count = await Fornecedor.count({where: where_cnt});
        let fornecedores = await Fornecedor.findAll(helper.criaCondicaoLista(params, where));
        
        let lista_fornecedores = []
        if(params.token_api.permitir_todos_fornecedores == 'N'){
            count = await Fornecedor.count({where: { ativ_empr: params.ativ_empr }});
            encontrou = false
            for(let x = 0; x < fornecedores; x++){
                for(let i = 0; i < params.token_api.fornecedores; i++){
                    if(fornecedores[x].codigo == params.token_api.fornecedores[i].fornecedor_id){
                        lista_fornecedores.push(fornecedores[x])
                    }
                }
            }
        }
        
        return {count, data: fornecedores}
    }catch(erro){
        throw erro
    }
}

module.exports.details = async function(params) {
	const fornecedor = await Fornecedor.findOne({ where: { codigo: params.codigo }});

    if(params.token_api != undefined)
        if(params.token_api.permitir_todos_fornecedores == 'N'){
            for(let i = 0; i < params.token_api.fornecedores; i++){
                if(fornecedor.codigo == params.token_api.fornecedores[i].fornecedor_id){
                    return fornecedor
                }
            }
        }

    return fornecedor
}

module.exports.create = async function(fornecedor) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		fornecedor.data_cadastro = data

        if (fornecedor.fax == undefined) fornecedor.fax = ''
        if (fornecedor.toll_free == undefined) fornecedor.toll_free = ''
        if (fornecedor.celular == undefined) fornecedor.celular = ''
        if (fornecedor.observacoes == undefined) fornecedor.observacoes = ''
        if (fornecedor.observacoes2 == undefined) fornecedor.observacoes2 = ''
        if (fornecedor.atividade == undefined) fornecedor.atividade = 0
        if (fornecedor.centro_custo == undefined) fornecedor.centro_custo = 0

		const fornecedoresSalvo = await Fornecedor.create(fornecedor)
		
        return await this.details(fornecedoresSalvo);
    }catch(erro){
		throw erro
	}
}

module.exports.update = async function(fornecedor) {
	try{
		const foundItem = await Fornecedor.findOne({ where: { codigo: fornecedor.codigo } });
		
		if (!foundItem) {
			throw `fornecedor ${id} não encontrado.`
		}

		delete fornecedor.data_cadastro

		return await foundItem.update(fornecedor)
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
	    await Fornecedor.destroy({ where: { codigo: { [Op.in]: ids } }})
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