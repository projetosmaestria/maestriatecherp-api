const APISax = require('../../models/geral/api_sax')

/*
 * Token de aplicação (header token-api-sax junto com o login do usuário): o parâmetro ativo com o token, ou null.
 * As listas do token (empresas, marcas, fornecedores, setores) não são mais carregadas: na API valem só as restrições
 * do usuário. Tokens de integração são tratados em services/geral/token_integracao.js.
 */
module.exports.token = async function(token) {
    if (!token) return null
    return APISax.findOne({ where: { token: token, ativo: 'S' } })
}
