/*
 * Venda e Faturamento > Tributações > Regras de contribuição previdenciária sobre a receita bruta (SAX desktop:
 * VENDAS/RegrasContribPrev.pas e VENDAS/CadRegraContribPrev.pas, permissão 378). O cálculo que usa as regras fica em
 * services/fiscal/tributacao/regras/contribuicao_previdenciaria.js.
 *   tabelas.js   domínios (transação, origem/destino, regime, pessoa, tipos de empresa, aplicações e listas)
 *   regras.js    conferência e normalização, vigência, conflito e prioridades (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado, colunas da grid e a ordem do desktop
 *   consulta.js  listagem, regra completa, buscas das listas, candidatas a conflito e o código da regra nova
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
