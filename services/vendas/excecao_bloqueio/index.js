/*
 * Venda e Faturamento > Cadastros > Exceções de bloqueio de vendas (SAX desktop: VENDAS/RegrasLiberaVenda.pas e
 * CadRegraLiberaVenda.pas, permissão 361). A exceção libera, nas etapas marcadas, a venda que os Parâmetros de
 * bloqueio de vendas (362) barrariam; o desktop confere em TClienteUtils.LiberaVenda.
 *   regras.js    dimensões, etapas, conferência e normalização, conflito entre exceções e prioridade (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem com o resumo das dimensões, exceção completa, nomes e busca das listas, usos da exceção
 *   gravacao.js  gravar (exceção + itens numa transação, com a conferência de conflito), ativar/inativar e excluir
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	regras, catalogo, listar: consulta.listar, ler: consulta.ler, buscar: consulta.buscar,
	gravar: gravacao.gravar, alterarSituacao: gravacao.alterarSituacao, excluir: gravacao.excluir,
};
