/*
 * Integração Mercos no SAX Web (SAX desktop: _Shared/integracoes/mercos).
 *   tabelas.js   permissão (433.11), caminhos da API, paginação e limite de requisições
 *   regras.js    URL, mensagens de erro, produto da Mercos e paginação (puras)
 *   cliente.js   cliente HTTP da API Mercos (tokens nos cabeçalhos, 429 e páginas); só leitura
 *   empresas.js  empresas com a integração ativa (os tokens nunca vão para a tela)
 *   produtos.js  Produtos Mercos: lista da Mercos ligada ao SAX (cadastrados e não cadastrados)
 *   configuracao.js  parâmetros por empresa (integracao_mercos + listas), tokens cifrados da web
 *   vinculos.js  vínculo dos cadastros com a Mercos por empresa (Mais ações > Mercos)
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const { criarCliente } = require('./cliente');
const empresas = require('./empresas');
const produtos = require('./produtos');
const configuracao = require('./configuracao');
const vinculos = require('./vinculos');

module.exports = { tabelas, regras, criarCliente, empresas, produtos, configuracao, vinculos };
