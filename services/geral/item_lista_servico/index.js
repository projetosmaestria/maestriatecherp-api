/*
 * Venda e Faturamento > Tributações > Itens da lista de serviços (LC 116/03) (SAX desktop: VENDAS/ItemListaServico.pas e
 * VENDAS/CadItemListaServico.pas, permissão 380). O item é usado nas regras de ISS e de IBS/CBS, nos tipos de serviço,
 * nos serviços e nos documentos de serviço (nota, orçamento, ordem de faturamento, pré-nota e contrato).
 *   regras.js    conferência e normalização (item "NN.NN", descrição, códigos de tributação do município)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  estrutura do banco, listagem, item completo e onde o item e cada código de tributação são usados
 *   gravacao.js  gravar (item + códigos de tributação numa transação) e excluir
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { regras, catalogo, listar: consulta.listar, ler: consulta.ler, estrutura: consulta.estrutura, gravar: gravacao.gravar, excluir: gravacao.excluir };
