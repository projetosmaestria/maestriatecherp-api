const APISax = require('../../models/geral/api_sax')
const APISaxEmpresa = require('../../models/geral/api_sax_empresas')
const APISaxMarca = require('../../models/geral/api_sax_marca')
const APISaxFornecedor = require('../../models/geral/api_sax_fornecedor')
const APISaxSetorEstoque = require('../../models/geral/api_sax_setor_estoque')

module.exports.token = async function(token) {
    let token_api = await APISax.findOne({ where: { token: token, ativo: 'S' }})

    if(token_api != null){
        if(token_api.permitir_todas_empresas == 'N'){
            token_api.empresas = await APISaxEmpresa.findOne({ where: { paramentro_api_sax_id: token_api.id }})
        }
        if(token_api.permitir_todas_marcas == 'N'){
            token_api.marcas = await APISaxMarca.findOne({ where: { paramentro_api_sax_id: token_api.id }})
        }
        if(token_api.permitir_todos_fornecedores == 'N'){
            token_api.fornecedores = await APISaxFornecedor.findOne({ where: { paramentro_api_sax_id: token_api.id }})
        }
        if(token_api.permitir_todos_setores == 'N'){
            token_api.setores = await APISaxSetorEstoque.findOne({ where: { paramentro_api_sax_id: token_api.id }})
        }
    }

    return token_api
}