const Op = require('sequelize').Op;
const Fornecedor = require('../../models/compra/fornecedor');
const FornecedorPrazoEstado = require('../../models/compra/fornecedor_prazo_estado');
const helper = require('../../utils/helper.util');

async function SalvaPrazoEstado(fornecedor) {
    let prazos = await FornecedorPrazoEstado.findAll({ where: { id_fornecedor: fornecedor.codigo }})

    // remove prazos antigos
    for(let x = 0; x < prazos.length; x++)
    {
        let prazo = prazos[x].dataValues
        let encontrou = false
        for(let y = 0; y < fornecedor.prazo_entrega_estado.length; y++)
        {
            let prazo_forn = fornecedor.prazo_entrega_estado[y]

            if(
                prazo.estado == prazo_forn.estado &&
                prazo.prazo == prazo_forn.prazo &&
                prazo.capital_interior == prazo_forn.capital_interior
            )
            {
                encontrou = true
                break;
            }
        }

        if(!encontrou)
            await FornecedorPrazoEstado.destroy({ where: { id: prazo.id } })
        
    }

    // insere novos
    if(fornecedor.prazo_entrega_estado)
        for(let i = 0; i < fornecedor.prazo_entrega_estado.length; i++)
        {
            let prazo_forn = fornecedor.prazo_entrega_estado[i]
            prazo_forn.id_fornecedor = fornecedor.codigo
            console.log(prazo_forn)
            if(! await FornecedorPrazoEstado.findOne({ where: {
                id_fornecedor: prazo_forn.id_fornecedor,
                estado: prazo_forn.estado,
                prazo: prazo_forn.prazo,
                capital_interior: prazo_forn.capital_interior
            }}))
            {
                await FornecedorPrazoEstado.create(prazo_forn)
            }
        }
}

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
	let fornecedor = await Fornecedor.findOne({ where: { codigo: params.codigo }});
    if(fornecedor)
    {
        fornecedor = fornecedor.dataValues
        fornecedor.prazo_entrega_estado = await FornecedorPrazoEstado.findAll({ where: { id_fornecedor: fornecedor.codigo }})
    }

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
        if(fornecedor.cnae == '') fornecedor.cnae = 0
        if(fornecedor.cliente_copia_id == '') fornecedor.cliente_copia_id = 0
        if(fornecedor.transportadora_id == '') fornecedor.transportadora_id = 0
        if(fornecedor.rede_grupo_id == '') fornecedor.rede_grupo_id = 0
        if(fornecedor.depart_id == '') fornecedor.depart_id = 0
        if(fornecedor.centro_custo_id == '') fornecedor.centro_custo_id = 0
        if(fornecedor.projeto_id == '') fornecedor.projeto_id = 0
        if(fornecedor.atividade_id == '') fornecedor.atividade_id = 0
        if(fornecedor.forma_pgto_compra_automatica_id == '') fornecedor.forma_pgto_compra_automatica_id = 0
        if(fornecedor.tipo_pgto_compra_automatica_id == '') fornecedor.tipo_pgto_compra_automatica_id = 0
        if(fornecedor.prev_entrega_compra_automatica == '') fornecedor.prev_entrega_compra_automatica = 0
        if(fornecedor.taf == '') fornecedor.taf = 0
        if(fornecedor.regestadual == '') fornecedor.regestadual = 0

		const fornecedoresSalvo = await Fornecedor.create(fornecedor)
        fornecedor.codigo = fornecedoresSalvo.dataValues.codigo
        await SalvaPrazoEstado(fornecedor)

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

        await SalvaPrazoEstado(fornecedor)

		delete fornecedor.data_cadastro
        if(fornecedor.cnae == '') fornecedor.cnae = 0
        if(fornecedor.cliente_copia_id == '') fornecedor.cliente_copia_id = 0
        if(fornecedor.transportadora_id == '') fornecedor.transportadora_id = 0
        if(fornecedor.rede_grupo_id == '') fornecedor.rede_grupo_id = 0
        if(fornecedor.depart_id == '') fornecedor.depart_id = 0
        if(fornecedor.centro_custo_id == '') fornecedor.centro_custo_id = 0
        if(fornecedor.projeto_id == '') fornecedor.projeto_id = 0
        if(fornecedor.atividade_id == '') fornecedor.atividade_id = 0
        if(fornecedor.forma_pgto_compra_automatica_id == '') fornecedor.forma_pgto_compra_automatica_id = 0
        if(fornecedor.tipo_pgto_compra_automatica_id == '') fornecedor.tipo_pgto_compra_automatica_id = 0
        if(fornecedor.prev_entrega_compra_automatica == '') fornecedor.prev_entrega_compra_automatica = 0
        if(fornecedor.taf == '') fornecedor.taf = 0
        if(fornecedor.regestadual == '') fornecedor.regestadual = 0
        
        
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