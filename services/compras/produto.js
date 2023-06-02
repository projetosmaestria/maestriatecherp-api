const Op = require('sequelize').Op;
const Produto = require('../../models/compra/produto');
const ProdutoGrupo = require('../../models/compra/produto_grupo');
const ProdutoSubgrupo = require('../../models/compra/produto_subgrupo');
const Marca = require('../../models/compra/marca');
const TabPreco = require('../../models/financeiro/tabela_preco')
const TabPrecoProduto = require('../../models/financeiro/tabela_preco_produto')
const helper = require('../../utils/helper.util');
const Fornecedor = require('../../models/compra/fornecedor');

async function AddTabela(produto, params){
    let tabela = null
    if( params == undefined || params.tabela == null ){
        tabela = await TabPreco.findOne({ where: { ativo: 'S', padrao: 'S' }})
    }else{
        tabela = await TabPreco.findOne({ where: { codigo: params.tabela, ativo: 'S' }})
    }

    if(tabela != null){
        tabela = tabela.dataValues
        let t_prod = await TabPrecoProduto.findOne({ where: { tabela: tabela.codigo, produto: produto.codigo }})
        if(t_prod != null){
            tabela.produto = t_prod.dataValues
            
            delete tabela.produto.codigo
            delete tabela.produto.tabela
            delete tabela.produto.produto

            produto.tabela = tabela
        }
    }
    return produto
}

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, descricao: { [Op.like]: `%${params.texto}%` }, descr_reduz: { [Op.like]: `%${params.texto}%` } } });
	}
	
    let produtos = await Produto.findAll(helper.criaCondicaoLista(params, where));
	
	let lista_produtos = []
	for(let i = 0; i < produtos.length; i++){
		lista_produtos.push(await AddTabela(produtos[i].dataValues))
	}

	return lista_produtos
}

module.exports.details = async function(params) {
	try{
		let produto = await Produto.findOne({ where: { codigo: params.codigo }});
		if(produto != null){
			produto = await AddTabela(produto.dataValues)
			produto.marca = await Marca.findOne({ where: {codigo: produto.marca_id}})
			produto.ult_fornecedor = await Fornecedor.findOne({ where: {codigo: produto.ult_fornecedor_id}})
			produto.grupo = await ProdutoGrupo.findOne({ where: {codigo: produto.grupo_id}})
			produto.subgrupo = await ProdutoSubgrupo.findOne({ where: {codigo: produto.subgrupo_id}})
		}

		return produto
	}catch(erro){
		throw erro
	}
}

module.exports.create = async function(produto) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		
		produto.data_cadastro = data

		const produtoSalvo = await Produto.create(produto)
		
		produto.codigo = produtoSalvo.codigo
		
		return await this.details(produtoSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(produto) {
	try{
		const foundItem = await Produto.findOne({ where: { codigo: produto.codigo } });
		
		if (!foundItem) {
			throw `Produto ${id} não encontrado.`
		}

		delete produto.data_cadastro

		return await foundItem.update(produto)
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
	    await Produto.destroy({ where: { codigo: { [Op.in]: ids } }})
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