const Op = require('sequelize').Op;
const Cliente = require('../../models/geral/cliente');
const RedeGrupo = require('../../models/geral/rede_grupo');
const Vendedor = require('../../models/vendas/colaborador');
const helper = require('../../utils/helper.util');

module.exports.list = async function(params) {
	var where = [];
	if (typeof params.texto !== 'undefined' && params.texto != '') {
		where.push({ [Op.or]: { codigo: { [Op.like]: `%${helper.verificarDecodificarPk(params.texto)}%` }, id_interna: { [Op.like]: `%${params.texto}%` }, cod_externo: { [Op.like]: `%${params.texto}%` } } });
	}
	
    let clientes = await Cliente.findAll(helper.criaCondicaoLista(params, where));
	
	let lista_clientes = []
	for(let i = 0; i < clientes.length; i++){
		lista_clientes.push(clientes[i].dataValues)
	}

	return lista_clientes
}

module.exports.details = async function(params) {
	try{
		let cliente = await Cliente.findOne({ where: { codigo: params.codigo }});
		if(cliente != null){
			cliente = cliente.dataValues
			cliente.vendedor = await Vendedor.findOne({ where: {codigo: cliente.vendedor_id}})
			cliente.rede_grupo = await RedeGrupo.findOne({ where: {codigo: cliente.rede_grupo_id}})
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