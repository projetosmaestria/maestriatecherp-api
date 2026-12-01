/*
 * Venda e Faturamento > Cadastros > Regras de comissão (SAX desktop: VENDAS/RegrasComis.pas e CadRegraComis.pas,
 * permissão 360). Não é a "Regra comissão marketplace" (695), que é outra tela.
 *   regras.js    dimensões de aplicação, conferência e normalização, conflito entre regras e prioridade (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado, colunas da grid e a ordem de prioridade do desktop
 *   consulta.js  listagem com o resumo das dimensões, regra completa e nomes dos itens das listas
 *   gravacao.js  gravar (regra + itens + faixas numa transação, com a conferência de conflito) e excluir
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { regras, catalogo, listar: consulta.listar, ler: consulta.ler, nomes: consulta.nomes, buscar: consulta.buscar, gravar: gravacao.gravar, excluir: gravacao.excluir };
