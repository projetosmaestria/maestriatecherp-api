/*
 * Venda e Faturamento > Produtos > Modelos de produto (SAX desktop: u_consultaModeloProduto.pas e
 * u_cadastroModeloProduto.pas). Os produtos apontam para o modelo em cad_prod.ID_MODELO.
 *   regras.js    conferência do que a tela manda (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem e modelo com o uso
 *   gravacao.js  gravar, excluir e inativar/reativar
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { regras, catalogo, listar: consulta.listar, ler: consulta.ler, gravar: gravacao.gravar, excluir: gravacao.excluir, mudarSituacao: gravacao.mudarSituacao };
