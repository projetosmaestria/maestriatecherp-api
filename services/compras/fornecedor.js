const Sequelize = require('sequelize');
const bancoEmpresa = require('../../utils/banco_empresa');
const Op = Sequelize.Op;
const Fornecedor = require('../../models/compra/fornecedor');
const FornecedorPrazoEstado = require('../../models/compra/fornecedor_prazo_estado');
const Marketplace = require('../../models/compra/fornecedor_marketplaces_ids');
const Mercos = require('../../models/compra/transportadora_mercos');
const helper = require('../../utils/helper.util');

// Remove itens repetidos da lista enviada (o último informado prevalece)
function SemRepetidos(lista, chave) {
    const porChave = new Map()
    for (const item of (Array.isArray(lista) ? lista : [])) porChave.set(chave(item), item)
    return [...porChave.values()]
}

// Sincroniza os prazos de entrega por estado: um prazo por fornecedor + estado + capital/interior
async function SalvaPrazoEstado(fornecedor) {
    const chave = (p) => `${String(p.estado || '').toUpperCase()}|${String(p.capital_interior || 'INTERIOR').toUpperCase()}`
    const enviados = SemRepetidos(fornecedor.prazo_entrega_estado, chave)
    const gravados = await FornecedorPrazoEstado.findAll({ where: { id_fornecedor: fornecedor.codigo }})

    for (const gravado of gravados) {
        const enviado = enviados.find(p => chave(p) === chave(gravado))
        if (!enviado) await FornecedorPrazoEstado.destroy({ where: { id: gravado.id } })
        else if (Number(enviado.prazo) !== Number(gravado.prazo)) await gravado.update({ prazo: Number(enviado.prazo) || 0 })
    }

    for (const enviado of enviados) {
        if (gravados.some(g => chave(g) === chave(enviado))) continue
        await FornecedorPrazoEstado.create({
            id_fornecedor: fornecedor.codigo,
            estado: String(enviado.estado || '').toUpperCase(),
            capital_interior: String(enviado.capital_interior || 'INTERIOR').toUpperCase(),
            prazo: Number(enviado.prazo) || 0,
        })
    }
}

// Sincroniza os IDs do fornecedor nos marketplaces (o formulário envia a lista em "marketplaces")
async function SalvaMarketplace(fornecedor) {
    const chave = (m) => `${String(m.marketplace || '').toUpperCase()}|${String(m.marketplace_id || '')}`
    const enviados = SemRepetidos(fornecedor.marketplaces, chave)
    const gravados = await Marketplace.findAll({ where: { fornecedor_id: fornecedor.codigo }})

    for (const gravado of gravados) {
        if (!enviados.some(m => chave(m) === chave(gravado))) await Marketplace.destroy({ where: { id: gravado.id } })
    }

    for (const enviado of enviados) {
        if (gravados.some(g => chave(g) === chave(enviado))) continue
        await Marketplace.create({
            fornecedor_id: fornecedor.codigo,
            marketplace_id: String(enviado.marketplace_id || ''),
            marketplace: String(enviado.marketplace || '').toUpperCase(),
        })
    }
}

// Sincroniza os IDs da transportadora no Mercos: um ID por fornecedor + filial
async function SalvaMercos(fornecedor) {
    const chave = (m) => String(parseInt(m.filial, 10) || 0)
    const enviados = SemRepetidos(fornecedor.transportadora_mercos, chave)
    const gravados = await Mercos.findAll({ where: { fornecedor_id: fornecedor.codigo }})

    for (const gravado of gravados) {
        const enviado = enviados.find(m => chave(m) === chave(gravado))
        if (!enviado) await Mercos.destroy({ where: { id: gravado.id } })
        else if (String(enviado.mercos_id || '') !== String(gravado.mercos_id || '') || String(enviado.descricao || '') !== String(gravado.descricao || ''))
            await gravado.update({ mercos_id: enviado.mercos_id || null, descricao: enviado.descricao || null })
    }

    for (const enviado of enviados) {
        if (gravados.some(g => chave(g) === chave(enviado))) continue
        await Mercos.create({
            fornecedor_id: fornecedor.codigo,
            filial: parseInt(enviado.filial, 10) || 0,
            mercos_id: enviado.mercos_id || null,
            descricao: enviado.descricao || null,
        })
    }
}

// Campos de cad_forn que apontam para outros cadastros. Sem chave estrangeira no banco porque o
// SAX desktop grava 0 para "sem vínculo"; a API valida que o código informado existe.
const VINCULOS = [
    { campo: 'cnae', nome: 'Atividade (CNAE)', model: () => require('../../models/parametro/atividade') },
    { campo: 'cliente_copia_id', nome: 'Cliente cópia', model: () => require('../../models/geral/cliente') },
    { campo: 'transportadora_id', nome: 'Transportadora', model: () => Fornecedor },
    { campo: 'rede_grupo_id', nome: 'Rede/grupo', model: () => require('../../models/geral/rede_grupo') },
    { campo: 'depart_id', nome: 'Centro de custo', model: () => require('../../models/financeiro/centro_custo') },
    { campo: 'centro_custo_id', nome: 'Plano financeiro', model: () => require('../../models/financeiro/plano_financeiro') },
    { campo: 'projeto_id', nome: 'Projeto', model: () => require('../../models/geral/projeto') },
    { campo: 'atividade_id', nome: 'Atividade do projeto', model: () => require('../../models/geral/projetos_atividade'), projeto: 'projeto_id' },
    { campo: 'forma_pgto_compra_automatica_id', nome: 'Forma de pagamento (compra automática)', model: () => require('../../models/financeiro/forma_pagamento') },
    { campo: 'tipo_pgto_compra_automatica_id', nome: 'Tipo de pagamento (compra automática)', model: () => require('../../models/financeiro/tipo_recebimento') },
    { campo: 'tipo_pagamento_split_id', nome: 'Tipo de pagamento (split)', model: () => require('../../models/financeiro/tipo_recebimento') },
    { campo: 'plano_financeiro_split_id', nome: 'Plano financeiro (split)', model: () => require('../../models/financeiro/plano_financeiro') },
    { campo: 'centro_custo_split_id', nome: 'Centro de custo (split)', model: () => require('../../models/financeiro/centro_custo') },
    { campo: 'projeto_split_id', nome: 'Projeto (split)', model: () => require('../../models/geral/projeto') },
    { campo: 'atividade_split_id', nome: 'Atividade do projeto (split)', model: () => require('../../models/geral/projetos_atividade'), projeto: 'projeto_split_id' },
]
const SEM_BANCO = ['', '000-0']

// Erro de validação: o controller responde 422 com a mensagem
class VinculoInvalido extends Error {}

async function ValidaVinculos(fornecedor) {
    const invalidos = []

    for (const vinculo of VINCULOS) {
        const valor = fornecedor[vinculo.campo]
        if (valor === undefined || valor === null || valor === '' || Number(valor) === 0) continue

        const registro = await vinculo.model().findByPk(valor)
        if (!registro) {
            invalidos.push(`${vinculo.nome}: código ${valor} não encontrado`)
        } else if (vinculo.projeto && Number(fornecedor[vinculo.projeto]) > 0 && Number(registro.get('lig_id_projeto')) !== Number(fornecedor[vinculo.projeto])) {
            invalidos.push(`${vinculo.nome}: a atividade ${valor} não pertence ao projeto ${fornecedor[vinculo.projeto]}`)
        }
    }

    if (fornecedor.banco !== undefined && fornecedor.banco !== null && !SEM_BANCO.includes(String(fornecedor.banco).trim())) {
        const Banco = require('../../models/financeiro/banco')
        if (!await Banco.findByPk(String(fornecedor.banco).trim())) invalidos.push(`Banco: código ${fornecedor.banco} não encontrado`)
    }

    if (invalidos.length) throw new VinculoInvalido(invalidos.join('; '))
}

module.exports.VinculoInvalido = VinculoInvalido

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
        // Filtro avançado já compilado pelo controller (catálogo em controllers/compra/fornecedor_filtros.js)
        if (params.colaborador_sql) {
            where.push({ [Op.and]: Sequelize.literal(params.colaborador_sql) });
        }
        if (params.avancado_sql) {
            // Dentro de Op.and: um literal sozinho na lista seria lido como a sintaxe antiga [sql, replacements]
            where.push({ [Op.and]: Sequelize.literal(params.avancado_sql) });
        }
        
        // A condição completa inclui os filtros de situação e período; o total precisa usar a mesma condição
        const condicao = helper.criaCondicaoLista(params, where);
        // "nome_exibicao": fantasia quando tem letras/números (há cadastros com "********" ou espaço no início), senão a razão social
        if (condicao.order && condicao.order[0] && condicao.order[0][0] === 'nome_exibicao') {
            const direcao = String(condicao.order[0][1]).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
            condicao.order = [[Sequelize.literal("CASE WHEN TRIM(NOME_FANTASIA) REGEXP '[A-Za-z0-9]' THEN TRIM(NOME_FANTASIA) ELSE TRIM(RAZAO_SOCIAL) END"), direcao]];
        }
        // Colunas escolhidas na grid que não são atributos do cadastro: [sql, apelido]; a ordem pode ser por uma delas
        if (Array.isArray(params.colunas_extra) && params.colunas_extra.length) {
            condicao.attributes = { include: params.colunas_extra.map(([sql, apelido]) => [Sequelize.literal(sql), apelido]) };
            const pedida = condicao.order && condicao.order[0] && params.colunas_extra.find(([, apelido]) => apelido === `col_${condicao.order[0][0]}`);
            if (pedida) {
                condicao.order = [[Sequelize.literal(`\`${pedida[1]}\``), String(condicao.order[0][1]).toLowerCase() === 'desc' ? 'DESC' : 'ASC']];
            }
        }
        let count = await Fornecedor.count({ where: condicao.where });
        if (params.somente_total) return { count, data: [] };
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
        
        await ValidaVinculos(fornecedor)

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

        await ValidaVinculos(fornecedor)

        // Listas vinculadas só são sincronizadas quando enviadas (edições parciais, como a da conciliação OFX, não as apagam)
        if (Array.isArray(fornecedor.prazo_entrega_estado)) await SalvaPrazoEstado(fornecedor)
        if (Array.isArray(fornecedor.marketplaces)) await SalvaMarketplace(fornecedor)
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

// Dados que pertencem só ao fornecedor: excluídos junto com o cadastro, na mesma transação
// (contatos, anexos, cidades atendidas, colaboradores vinculados, prazos por UF e IDs nas integrações)
const PRINCIPAL = bancoEmpresa.banco('principal');
const DADOS_PROPRIOS = () => [
    ['for_cont', 'FORNECEDOR'],
    ['cidades_fornecedor', 'FORNECEDOR_ID'],
    ['fornecedor_colaborador', 'FORNECEDOR_ID'],
    ['fornecedor_marketplaces_ids', 'FORNECEDOR_ID'],
    ['fornecedor_mercos_filial', 'FORNECEDOR_ID'],
    ['fornecedor_mercos_ids', 'FORNECEDOR_ID'],
    ['transportadora_mercos', 'FORNECEDOR_ID'],
    ['transportadora_anymarket', 'FORNECEDOR_ID'],
    ['transportadora_precode', 'FORNECEDOR_ID'],
    ['fornecedor_transportad_tray_ids', 'FORNECEDOR_ID'],
    ['fornecedor_anymarket_estados', 'FORNECEDOR_ID'],
    ['fornecedor_lojaintegrada_estado', 'FORNECEDOR_ID'],
    ['fornecedor_plug4market_estados', 'FORNECEDOR_ID'],
    ['fornecedor_vtex_estados', 'FORNECEDOR_ID'],
    [`${PRINCIPAL}.for_prazoporestado`, 'LIG_ID_FORNECEDOR'],
    [`${PRINCIPAL}.anexos_fornecedor`, 'LIG_ID_FORNECEDOR'],
]

// Exclui os fornecedores (já conferidos sem uso pelo controller) e os dados próprios de cada um
module.exports.delete = async function(ids) {
    const database = Fornecedor.sequelize
    return database.transaction(async (transaction) => {
        for (const [tabela, coluna] of DADOS_PROPRIOS()) {
            try {
                await database.query(`DELETE FROM ${tabela} WHERE ${coluna} IN (:ids)`, { replacements: { ids }, transaction })
            } catch (erro) {
                // Tabela de módulo que o cliente não tem
                const codigo = erro && erro.original ? erro.original.code : ''
                if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(codigo)) throw erro
            }
        }
        return Fornecedor.destroy({ where: { codigo: { [Op.in]: ids } }, transaction })
    })
}
