/*
 * Venda e Faturamento > Tributações > Itens da NBS (SAX desktop: VENDAS/ItemListaServicoNBS.pas e
 * CadItemListaServicoNBS.pas, permissão 380).
 *   regras.js    código NBS, nível na hierarquia e conferência (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  estrutura do banco, listagem, item com o caminho na hierarquia e os usos
 *   gravacao.js  gravar e excluir (transação)
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	regras, catalogo, estrutura: consulta.estrutura, listar: consulta.listar, ler: consulta.ler, gravar: gravacao.gravar, excluir: gravacao.excluir,
};
