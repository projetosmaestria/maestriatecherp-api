/*
 * Venda e Faturamento > Tributações > Regras de IPI e II (SAX desktop: VENDAS/RegrasIPIeII.pas e CadRegraIPIeII.pas,
 * permissão 357). O cálculo que usa as regras fica em services/fiscal/tributacao/regras/ipi.js.
 *   tabelas.js   domínios (CST, regimes, livros, enquadramentos legais, selos, origens)
 *   regras.js    conferência e normalização, conflito entre regras e prioridade (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado, colunas da grid e a ordem do cálculo
 *   consulta.js  listagem com o resumo de cada parte, regra completa, buscas das listas e usos da regra
 *   gravacao.js  gravar (regra + itens + UFs numa transação, com a conferência de conflito) e excluir
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo, listar: consulta.listar, ler: consulta.ler, bruta: consulta.bruta, visivel: consulta.visivel, buscar: consulta.buscar, opcoesEmpresas: consulta.opcoesEmpresas,
	montar: gravacao.montar, gravar: gravacao.gravar, excluir: gravacao.excluir,
};
