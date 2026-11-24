/*
 * Vendas > Marketplace > Gerenciador de Comissão Marketplace (SAX desktop: TFrmGestaoComissaoMarketplace, permissão 696).
 *   tabelas.js    tipos, APIs, origens, períodos, permissões e os limites do recálculo
 *   regras.js     filtros, condições, origem e bloqueio do lançamento, conferência do manual e do recálculo (puras)
 *   calculo.js    cálculo da comissão de um pedido pelas regras de comissão marketplace (puro, como o desktop)
 *   catalogo.js   colunas da grid
 *   consulta.js   estrutura do banco, opções, lista com totais, lançamento com os itens e o pedido do lançamento manual
 *   gravacao.js   lançamento manual: incluir, alterar e excluir
 *   recalculo.js  simular e aplicar o recálculo (troca só as comissões calculadas pela regra)
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const calculo = require('./calculo');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const recalculo = require('./recalculo');

module.exports = { tabelas, regras, calculo, catalogo, consulta, gravacao, recalculo };
