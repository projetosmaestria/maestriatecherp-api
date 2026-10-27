const Sequelize = require('sequelize');
const Op = Sequelize.Op;
const Fornecedor = require('../../models/compra/fornecedor');
const FornecedorPrazoEstado = require('../../models/compra/fornecedor_prazo_estado');
const Marketplace = require('../../models/compra/fornecedor_marketplaces_ids');
const Mercos = require('../../models/compra/transportadora_mercos');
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

async function SalvaMarketplace(fornecedor){
    let marketplaces = await Marketplace.findAll({ where: { fornecedor_id: fornecedor.codigo }})

    // remove marketplaces antigos
    for(let x = 0; x < marketplaces.length; x++)
    {
        let marketplace = marketplaces[x].dataValues
        let encontrou = false
        for(let y = 0; y < fornecedor.marketplace.length; y++)
        {
            let marketplace_forn = fornecedor.marketplace[y]

            if(
                marketplace.fornecedor_id == marketplace_forn.fornecedor_id &&
                marketplace.marketplace_id == marketplace_forn.marketplace_id &&
                marketplace.marketplace == marketplace_forn.marketplace
            )
            {
                encontrou = true
                break;
            }
        }

        if(!encontrou)
            await Marketplace.destroy({ where: { id: marketplace.id } })
        
    }

    // insere novos
    if(fornecedor.marketplaces)
        for(let i = 0; i < fornecedor.marketplaces.length; i++)
        {
            let marketplace_forn = fornecedor.marketplaces[i]
            marketplace_forn.fornecedor_id = fornecedor.codigo
            
            if(! await Marketplace.findOne({ where: {
                fornecedor_id: marketplace_forn.fornecedor_id,
                marketplace_id: marketplace_forn.marketplace_id,
                marketplace: marketplace_forn.marketplace
            }}))
            {
                await Marketplace.create(marketplace_forn)
            }
        }
}

async function SalvaMercos(fornecedor){
    let mercos = await Mercos.findAll({ where: { fornecedor_id: fornecedor.codigo }})
    
    // remove mercos antigos
    for(let x = 0; x < mercos.length; x++)
    {
        let merc = mercos[x].dataValues
        let encontrou = false
        for(let y = 0; y < fornecedor.transportadora_mercos.length; y++)
        {
            let mercos_forn = fornecedor.transportadora_mercos[y]

            if(
                merc.filial == mercos_forn.filial &&
                merc.fornecedor_id == mercos_forn.fornecedor_id &&
                merc.mercos_id == mercos_forn.mercos_id
            )
            {
                encontrou = true
                break;
            }
        }

        if(!encontrou)
            await Mercos.destroy({ where: { id: merc.id } })
        
    }
    
    // insere novos
    if(fornecedor.transportadora_mercos)
        for(let i = 0; i < fornecedor.transportadora_mercos.length; i++)
        {
            let mercos_forn = fornecedor.transportadora_mercos[i]
            mercos_forn.fornecedor_id = fornecedor.codigo
            
            if(! await Mercos.findOne({ where: {
                filial: mercos_forn.filial,
                fornecedor_id: mercos_forn.fornecedor_id,
                mercos_id: mercos_forn.mercos_id
            }}))
            {
                await Mercos.create(mercos_forn)
            }
        }
}

module.exports.list = async function(params) {
    try{
        let where = [];

        // CNPJ/CPF fica gravado com máscara: busca só por dígitos compara ignorando pontuação
        const documentoDigitado = String(params.texto || '').replace(/[.\-\/\s]/g, '');
        if (/^\d{8,14}$/.test(documentoDigitado)) {
            const documentoSemMascara = Sequelize.fn('REPLACE', Sequelize.fn('REPLACE', Sequelize.fn('REPLACE', Sequelize.col('CNPJ'), '.', ''), '/', ''), '-', '');
            where.push(Sequelize.where(documentoSemMascara, { [Op.like]: `%${documentoDigitado}%` }));
        } else {
            where = helper.tratarBuscaTextoOuCodigo(params.texto, ['codigo', 'razao_social', 'nome_fantasia', 'cnpj', 'cidade'], where);
        }

        if (typeof params.ativ_empr !== 'undefined' && params.ativ_empr != '') {
            where.push({ ativ_empr: `${params.ativ_empr}` });
        }
        // Tipos que o colaborador pode visualizar (permissões 002.12 a 002.18); null = todos
        if (Array.isArray(params.tipos_permitidos)) {
            where.push({ ATIV_EMPR: { [Op.in]: params.tipos_permitidos.length ? params.tipos_permitidos : [''] } });
        }
        if (typeof params.estado !== 'undefined' && params.estado != '') {
            where.push({ estado: `${params.estado}` });
        }
        if (typeof params.fis_jur !== 'undefined' && params.fis_jur != '') {
            where.push({ fis_jur: `${params.fis_jur}` });
        }
        
        // A condição completa inclui os filtros de situação e período; o total precisa usar a mesma condição
        const condicao = helper.criaCondicaoLista(params, where);
        // "nome_exibicao": fantasia quando tem letras/números (há cadastros com "********" ou espaço no início), senão a razão social
        if (condicao.order && condicao.order[0] && condicao.order[0][0] === 'nome_exibicao') {
            const direcao = String(condicao.order[0][1]).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
            condicao.order = [[Sequelize.literal("CASE WHEN TRIM(NOME_FANTASIA) REGEXP '[A-Za-z0-9]' THEN TRIM(NOME_FANTASIA) ELSE TRIM(RAZAO_SOCIAL) END"), direcao]];
        }
        let count = await Fornecedor.count({ where: condicao.where });
        let fornecedores = await Fornecedor.findAll(condicao);
        
        let lista_fornecedores = []
        if(params.token_api && params.token_api.permitir_todos_fornecedores == 'N'){
            count = await Fornecedor.count({where: { ativ_empr: params.ativ_empr }});
            let fornecedoresPermitidos = Array.isArray(params.token_api.fornecedores) ? params.token_api.fornecedores : [];
            let permitidosIds = new Set(fornecedoresPermitidos.map(f => f.fornecedor_id));
            lista_fornecedores = fornecedores.filter(f => permitidosIds.has(f.codigo));
            fornecedores = lista_fornecedores;
            count = lista_fornecedores.length;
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
        fornecedor.marketplace = await Marketplace.findAll({ where: { fornecedor_id: fornecedor.codigo }})
        fornecedor.transportadora_mercos = await Mercos.findAll({ where: { fornecedor_id: fornecedor.codigo }})
    }

    if(fornecedor && params.token_api && params.token_api.permitir_todos_fornecedores == 'N'){
        let permitidos = Array.isArray(params.token_api.fornecedores) ? params.token_api.fornecedores : [];
        let temPermissao = permitidos.some(f => f.fornecedor_id == fornecedor.codigo);
        if(!temPermissao){
            return null;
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
        if(fornecedor.percentual_split == '') fornecedor.percentual_split = 0
        if(fornecedor.tipo_pagamento_split_id == '') fornecedor.tipo_pagamento_split_id = 0
        if(fornecedor.plano_financeiro_split_id == '') fornecedor.plano_financeiro_split_id = 0
        if(fornecedor.centro_custo_split_id == '') fornecedor.centro_custo_split_id = 0
        if(fornecedor.projetoatividade_ct_receb_split == '') fornecedor.projetoatividade_ct_receb_split = 0
        if(fornecedor.projeto_split_id == '') fornecedor.projeto_split_id = 0
        if(fornecedor.atividade_split_id == '') fornecedor.atividade_split_id = 0
        
		const fornecedoresSalvo = await Fornecedor.create(fornecedor)
        fornecedor.codigo = fornecedoresSalvo.dataValues.codigo

        await SalvaPrazoEstado(fornecedor)
        await SalvaMarketplace(fornecedor)
        await SalvaMercos(fornecedor)

        return await this.details(fornecedoresSalvo);
    }catch(erro){
		throw erro
	}
}

module.exports.update = async function(fornecedor) {
	try{
		const foundItem = await Fornecedor.findOne({ where: { codigo: fornecedor.codigo } });
		
		if (!foundItem) {
			return null
		}

        // Listas vinculadas só são sincronizadas quando enviadas (edições parciais, como a da conciliação OFX, não as apagam)
        if (Array.isArray(fornecedor.prazo_entrega_estado)) await SalvaPrazoEstado(fornecedor)
        if (Array.isArray(fornecedor.marketplace)) await SalvaMarketplace(fornecedor)
        if (Array.isArray(fornecedor.transportadora_mercos)) await SalvaMercos(fornecedor)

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

        if(fornecedor.percentual_split == '') fornecedor.percentual_split = 0
        if(fornecedor.tipo_pagamento_split_id == '') fornecedor.tipo_pagamento_split_id = 0
        if(fornecedor.plano_financeiro_split_id == '') fornecedor.plano_financeiro_split_id = 0
        if(fornecedor.centro_custo_split_id == '') fornecedor.centro_custo_split_id = 0
        if(fornecedor.projeto_split_id == '') fornecedor.projeto_split_id = 0
        if(fornecedor.atividade_split_id == '') fornecedor.atividade_split_id = 0
        
        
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