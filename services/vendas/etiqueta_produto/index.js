/*
 * Venda e Faturamento > Produtos > Etiquetas do produto (SAX desktop: _Shared/u_consultaImagem.pas e
 * u_cadastroImagem.pas): as imagens monocromáticas que os produtos recebem para a impressão de etiquetas.
 *   regras.js    conferência do BMP e do que a tela manda (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem (com a imagem), etiqueta completa e uso
 *   gravacao.js  gravar e excluir
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { regras, catalogo, listar: consulta.listar, ler: consulta.ler, gravar: gravacao.gravar, excluir: gravacao.excluir };
