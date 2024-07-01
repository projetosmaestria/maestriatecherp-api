const Op = require('sequelize').Op;
const Cliente = require('../../models/geral/cliente');
const RedeGrupo = require('../../models/geral/rede_grupo');
const Vendedor = require('../../models/vendas/colaborador');
const Setor = require('../../models/compra/setor');
const TabelaPreco = require('../../models/financeiro/tabela_preco');
const TabelaPrecoCliente = require('../../models/financeiro/tabela_preco_cliente');
const Fornecedor = require("../../models/compra/fornecedor")
const FormaPagamento = require("../../models/financeiro/forma_pagamento")
const TipoRecebimento = require("../../models/financeiro/tipo_recebimento")
const helper = require('../../utils/helper.util');
const ClienteFormaPagamento = require('../../models/geral/cliente_formas_pagamento');

async function TabelaPrecos(codigo){
	let ids = []
	let tClie = []
	const tabsClie = await TabelaPrecoCliente.findAll({where: {cliente: codigo}})
	for(let i = 0; i < tabsClie.length; i++){
		let t = tabsClie[i].dataValues
		tClie.push(t)
		ids.push(t.tabela)
	}

	let tabelas = []
	if(ids.length > 0){
		tabelas = await TabelaPreco.findAll({ where: { codigo: { [Op.in]: ids }, ativo: 'S' }});
		for(let x = 0; x < tabelas.length; x++){
			for(let y = 0; y < tClie.length; y++){
				if(tabelas[x].codigo == tClie[y].tabela){
					tabelas[x].padrao = tClie[y].padrao
					break
				}
			}
		}
	}

	return tabelas
}

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		let txt = params.texto
		if(['"',',','.','+','-','*'].includes(txt.substring(txt.length-1)) && !isNaN(parseInt(txt))){
			where.push({ [Op.and]: { codigo: helper.verificarDecodificarPk(txt.substring(0,txt.length-1)) }});
		}else{
			where = helper.buscaTexto(txt, ['nome', 'apelido', 'cpf'])
		}
	}
	
	let count = await Cliente.count();
    let clientes = await Cliente.findAll(helper.criaCondicaoLista(params, where));
	
	let lista_clientes = []
	for(let i = 0; i < clientes.length; i++){
		lista_clientes.push(clientes[i].dataValues)
	}

	return {count, data: lista_clientes}
}

module.exports.details = async function(params) {
	try{
		let cliente = await Cliente.findOne({ where: { codigo: params.codigo }});
		if(cliente != null){
			cliente = cliente.dataValues
			cliente.rede_grupo = await RedeGrupo.findOne({ where: {codigo: cliente.rede_grupo_id}})
			cliente.tabelas = await TabelaPrecos(cliente.codigo)
			cliente.transportadora = await Fornecedor.findOne({ where: { codigo: cliente.transportadora_id, ativo: 'S' }})
			cliente.vendedor = await Vendedor.findOne({ where: {codigo: cliente.vendedor_id, ativo: 'S'}})
			cliente.tipo_recebimento = await TipoRecebimento.findOne({ where: {codigo: cliente.tipo_recebimento_id, ativo: 'S'}})
			if(cliente.vendedor != null){
				cliente.vendedor = cliente.vendedor.dataValues
				cliente.vendedor.setor_obj = await Setor.findOne({ where: {codigo: cliente.vendedor.setor, ativo: 'S'} })
			}
			if (cliente.forma_pagamento_id != null) {
				cliente.forma_pagamento_padrao = await FormaPagamento.findOne({ where: { codigo: cliente.forma_pagamento_id, ativo: 'S' } })
			}
			cliente.forma_pagamento = await ClienteFormaPagamento.findAll({ where: { cliente_id: cliente.codigo } })
			/*if (cfp) {
				cliente.forma_pagamento = await FormaPagamento.findOne({ where: { codigo: cfp.forma_pagamento_id, ativo: 'S' } })
			}*/
		}
		return cliente
	}catch(erro){
		throw erro
	}
}

module.exports.create = async function(cliente) {
	try{
    	let datetime = new Date().toISOString().split('T')
		let data = datetime[0];
		let hora = datetime[1].split('.')[0];
		
		cliente.data_cadastro = data
		cliente.hora_cadastro = hora

		const clienteSalvo = await Cliente.create(cliente)
		
		cliente.codigo = clienteSalvo.codigo
		
		return await this.details(clienteSalvo);
	}catch(erro){
		throw erro
	}
}

module.exports.update = async function(cliente) {
	try{
		const foundItem = await Cliente.findOne({ where: { codigo: cliente.codigo } });
		
		if (!foundItem) {
			throw `Cliente ${id} não encontrado.`
		}
		
		return await foundItem.update(cliente)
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
	    await Cliente.destroy({ where: { codigo: { [Op.in]: ids } }})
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