const Op = require('sequelize').Op;
const Setor = require('../../models/compra/setor');
const Produto = require('../../models/compra/produto');
const ProdutoSetor = require('../../models/compra/produto_setor');
const SetorVendedor = require('../../models/compra/setores_vendedor');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
    try{
        var where = [];
        if (typeof params.texto !== 'undefined' && params.texto != '') {
            let txt = params.texto
            if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
                where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
            }else{
                where = helper.buscaTexto(txt, ['nome'])
            }
            where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, nome: { [Op.like]: `%${params.texto}%` } } });
        }
        
        if (typeof params.vendedor !== 'undefined' && params.vendedor != '') {
            let setVend = await SetorVendedor.findAll({ where: {vendedor: params.vendedor }})
            
            let ids = []
            for(let i = 0; i < setVend.length; i++){
                ids.push(setVend[i].dataValues.setor)
            }

            if(ids.length > 0){
                where.push({ [Op.and]: { codigo: { [Op.in]: ids }}})
            }
        }

        let setores = await Setor.findAll(helper.criaCondicaoLista(params, where));
        
        let lista_setores = []
        if(params.token_api.permitir_todos_setores == 'N'){
            for(let x = 0; x < setores; x++){
                for(let i = 0; i < params.token_api.setores; i++){
                    if(setores[x].codigo == params.token_api.setores[i].setor_id){
                        lista_setores.push(setores[x])
                    }
                }
            }
            
            return lista_setores
        }else{
            return setores
        }
    }catch(erro){
        throw erro
    }
}

module.exports.details = async function(params) {
	const setor = await Setor.findOne({ where: { codigo: params.codigo }});

    if(setor != null){
        if(params.token_api.permitir_todos_setores == 'N'){
            for(let i = 0; i < params.token_api.setores; i++){
                if(setor.codigo == params.token_api.setores[i].setor_id){
                    return setor
                }
            }
        }
    }

    return setor
}

module.exports.create = async function(setor) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		setor.data_cadastro = data
        setor.padrao_producao = (typeof setor.padrao_producao === 'undefined') ? "" : setor.padrao_producao;
        setor.padrao_venda = (typeof setor.padrao_producao === 'undefined') ? "" : setor.padrao_producao;
        setor.padrao_compra = (typeof setor.padrao_producao === 'undefined') ? "" : setor.padrao_producao;

		const setoresSalvo = await Setor.create(setor)
		
        const produtos = await Produto.findAll({ where: { ativo: "S" }, include: [{ model: UnidadeProduto, as: 'unidade_produto', where: { padr_ent: 'S' } }] });
        const bulk_produtos = [];
        produtos.forEach(async produto => {
            bulk_produtos.push({
                    produto: produto.codigo,
                    setor: setoresSalvo.codigo,
                    id_unid_prod: produto.unidade_produto.codigo,
                    fator_qtde: produto.unidade_produto.fator_qtde,
                    estoque: 0,
                    local_produto: '',
                    estoque_minimo: 0
            });
        });
	
        ProdutoSetor.bulkCreate(bulk_produtos)
            .then(function (response) {
                res.json(setor);
            })
            .catch(function (error) {
                console.log(error);
                res.status(500).send({
                    message: "Erro no cadastro do setor."
                });
            });
        
            return await this.details(setoresSalvo);
        }catch(erro){
            throw erro
        }
}

module.exports.update = async function(setor) {
	try{
		const foundItem = await Setor.findOne({ where: { codigo: setor.codigo } });
		
		if (!foundItem) {
			throw `Setor ${id} não encontrado.`
		}

		delete setor.data_cadastro

		return await foundItem.update(setor)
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
	    await Setor.destroy({ where: { codigo: { [Op.in]: ids } }})
            .then(result => {
                ProdutoSetor.destroy({ where: { setor: { [Op.in]: ids } } })
                .then(() => {
                    Setor.destroy({ where: { codigo: { [Op.in]: ids } } });
                })
                .catch(erro => {
                    throw erro
                });
                return result
            })
            .catch(erro => {
                throw erro
            })
	}catch(erro){
		throw erro
	}
}