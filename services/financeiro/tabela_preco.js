const Op = require('sequelize').Op;
const TabelaPreco = require('../../models/financeiro/tabela_preco');
const TabelaPrecoCliente = require('../../models/financeiro/tabela_preco_cliente');
const TabelaPrecoVendedor = require('../../models/vendas/tabela_preco_vendedor');
const TabelaPrecoProduto = require('../../models/compra/tabela_precos_produtos');
const servicoPrecos = require('../../services/precos');
const helper = require('../../utils/helper.util');

function AtualizaCliente(clientes, codigo){
    (clientes || []).forEach(async c=>{
        const tabClie = await TabelaPrecoCliente.findOne({where: {cliente: c.cliente, tabela: codigo}})
        if(tabClie != null){
            tabClie.update(c)
        }else{
            c.tabela = codigo
            TabelaPrecoCliente.create(c)
        }
    })
}

// Preços dos produtos da tabela: pelo serviço único de preços (services/precos), que recalcula LBV, LBC,
// ponto de equilíbrio e descontos e grava o log de preços. Assíncrono como antes (a resposta não espera).
function AtualizaProduto(produtos, codigo){
    if (!Array.isArray(produtos) || !produtos.length) return
    require('../../databases/sq_principal').transaction((transaction) => servicoPrecos.gravarLinhasTabela(codigo, produtos, { transaction }))
        .catch((erro) => console.error('Tabela de preço (preços dos produtos):', erro))
}

module.exports.list = async function(params) {
	var where = [];
	where = helper.tratarBuscaTextoOuCodigo(params.texto, ['codigo', 'descricao'], where);
    
    let ids = []
    
    // Tabelas de preço do cliente
    if (typeof params.cliente !== 'undefined' && params.cliente != '') {
        const tabsClie = await TabelaPrecoCliente.findAll({where: {cliente: params.cliente}})
        
        for(let i = 0; i < tabsClie.length; i++){
            let t = tabsClie[i].dataValues
            ids.push(t.tabela)
        }
    }
    
    // Tabelas de preço do vendedr
    if (ids.length == 0 && typeof params.vendedor !== 'undefined' && params.vendedor != '') {
        const tabsVend = await TabelaPrecoVendedor.findAll({where: {vendedor: params.vendedor}})

        for(let i = 0; i < tabsVend.length; i++){
            let t = tabsVend[i].dataValues
            ids.push(t.tabela)
        }
    }
    
    if(ids.length > 0){
        where.push({ [Op.or]: { codigo: { [Op.in]: ids }}})
    }

    if (typeof params.padrao !== 'undefined' && params.padrao != '') {
        where.push({ [Op.and]: { padrao: params.padrao}})
    }
    
    let count = await TabelaPreco.count({ where });
    let tabelas = await TabelaPreco.findAll(helper.criaCondicaoLista(params, where));
	
    if(tabelas.length == 0){
        tabelas = await TabelaPreco.findAll({ where: { ativo: 'S', padrao: 'S'}});
    }

	let lista_tabelas = []
	for(let i = 0; i < tabelas.length; i++){
		lista_tabelas.push(tabelas[i].dataValues)
	}

	return {count, data: lista_tabelas}
}

module.exports.details = async function(params) {
	let tabela = await TabelaPreco.findOne({ where: { codigo: params.codigo } });
    if(tabela != null){
        tabela = tabela.dataValues
        
        const tab_clientes = await TabelaPrecoCliente.findAll({ where: {tabela: tabela.codigo}})
        tabela.clientes = []
        tab_clientes.forEach(t=>{
            tabela.clientes.push(t.dataValues)
        })

        const tab_vendedores = await TabelaPrecoVendedor.findAll({ where: {tabela: tabela.codigo}})
        tabela.vendedores = []
        tab_vendedores.forEach(t=>{
            tabela.vendedores.push(t.dataValues)
        })

        const tab_produtos = await TabelaPrecoProduto.findAll({ where: {tabela: tabela.codigo}})
        tabela.produtos = []
        tab_produtos.forEach(t=>{
            tabela.produtos.push(t.dataValues)
        })
        
        if(tabela.padrao != 'S'){
            let tmp = null;
            if(params.cliente != undefined){
                for(let x = 0; x < tabela.clientes.length; x++){
                    if(tabela.clientes[x].codigo == params.cliente){
                        tmp = tabela
                    }
                }
            }else
            if(params.vendedor != undefined){
                for(let x = 0; x < tabela.vendedores.length; x++){
                    if(tabela.vendedores[x].codigo == params.vendedor){
                        tmp = tabela
                    }
                }
            }

            if(params.cliente != undefined || params.vendedor != undefined){
                tabela = tmp
            }
        }
    }
	return tabela
}

module.exports.produto = async (param)=>{
    // list() devolve { count, data }: percorre as tabelas (todas, sem paginar)
    const tabelas = (await module.exports.list({ limit: -1 })).data

    let lista = []
    
    // Cliente
    for(let i = 0; i < tabelas.length; i++){
        let tabCliente;
        if(param.opc == 'cliente'){
            tabCliente = await TabelaPrecoCliente.findAll({where: { tabela: tabelas[i].codigo, cliente: param.id }})
        }else{
            tabCliente = await TabelaPrecoVendedor.findAll({where: { tabela: tabelas[i].codigo, vendedor: param.id }})
        }
        
        if(tabCliente.length > 0){
            lista.push(tabelas[i])
        }
    }

    return lista
}

module.exports.create = async function(tabela) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		let hora = datetime[1].split('.')[0];
		
		tabela.data_cadastro = data
		const tabelaSalva = await TabelaPreco.create(tabela)
            .then(async result => {
                AtualizaCliente(tabela.clientes, result.dataValues.codigo)
                AtualizaProduto(tabela.produtos, result.dataValues.codigo)

                return await result.dataValues;
            })
            .catch(err => {
                throw err
            });
		
		return await this.details(tabelaSalva);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(tabela) {
	try{
		const foundItem = await TabelaPreco.findOne({ where: { codigo: tabela.codigo } });
		
		if (!foundItem) {
			throw `Tabela de preços ${id} não encontrada.`
		}
		
        delete tabela.data_cadastro

		return await foundItem.update(tabela)
			.then(async result => {
                AtualizaCliente(tabela.clientes, result.dataValues.codigo)
                AtualizaProduto(tabela.produtos, result.dataValues.codigo)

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
	await TabelaPreco.destroy({ where: { codigo: { [Op.in]: ids } }})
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