/*
 * Venda e Faturamento > Tributações > Regras de CFOP (SAX desktop: VENDAS/RegrasCFOP.pas e VENDAS/CadRegraCFOP.pas,
 * permissão 036). O cálculo que usa as regras fica em services/fiscal/tributacao/regras/cfop.js.
 *   tabelas.js   domínios (entrada/saída, domínio, tipos de empresa, aplicações e listas, tipos de produto)
 *   regras.js    conferência e normalização, CFOPs gerados e prioridades (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado, colunas da grid e a ordem do desktop
 *   consulta.js  listagem, regra completa, transações que usam a regra, buscas das listas e o código da regra nova
 *   gravacao.js  gravar (regra + itens numa transação, com as conferências) e excluir
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo, listar: consulta.listar, ler: consulta.ler, bruta: consulta.bruta, buscar: consulta.buscar, gravar: gravacao.gravar, excluir: gravacao.excluir,
};
