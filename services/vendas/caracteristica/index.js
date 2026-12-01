/*
 * Venda e Faturamento > Cadastros > Produtos > Características (SAX desktop: _Shared/Caracteristicas.pas e
 * CadCaracteristica.pas, permissão 079). Os valores ficam em carac_prod (produtos), caracteristica_padronizado e
 * principal.carac_orca (itens de orçamento); os parâmetros do sistema marcam as do cálculo de peso e volume.
 *   regras.js    conferência e normalização (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem, característica completa e uso
 *   gravacao.js  gravar e excluir (com a conferência de uso)
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { regras, catalogo, opcoesBanco: consulta.opcoesBanco, listar: consulta.listar, ler: consulta.ler, gravar: gravacao.gravar, excluir: gravacao.excluir };
