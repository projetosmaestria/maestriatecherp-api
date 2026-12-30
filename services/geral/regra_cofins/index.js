/*
 * Venda e Faturamento > Tributações > Regras de Cofins, PIS/Pasep e CSLL (SAX desktop: VENDAS/RegrasCofins.pas e
 * CadRegraCofins.pas, permissão 355). O cálculo que usa as regras fica em services/fiscal/tributacao/regras/cofins.js.
 *   tabelas.js   domínios (transações, regimes, CSTs, aplicações, listas, tipos de produto)
 *   regras.js    conferência e normalização, conflito entre regras e prioridade (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado, colunas da grid e a ordem do cálculo
 *   consulta.js  estrutura do banco, listagem com o resumo de cada parte, regra completa, buscas das listas e usos
 *   gravacao.js  gravar (regra + itens + UFs numa transação, com a conferência de conflito) e excluir
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo, estrutura: consulta.estrutura, listar: consulta.listar, ler: consulta.ler, bruta: consulta.bruta, buscar: consulta.buscar,
	montar: gravacao.montar, gravar: gravacao.gravar, excluir: gravacao.excluir,
};
