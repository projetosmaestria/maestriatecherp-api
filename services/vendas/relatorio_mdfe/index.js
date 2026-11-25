/*
 * Venda e Faturamento > Relatórios gerenciais > Relatórios MDF-e (SAX desktop: TFrm_RelatoriosMDFe e relatorioMdfe.fr3).
 *   tabelas.js   situações, agrupamentos, periodicidades e a permissão
 *   regras.js    filtros, condições, agrupamento, dias até o encerramento, totais e descrição dos filtros (puras)
 *   catalogo.js  colunas da grid
 *   consulta.js  estrutura do banco, opções, lista, relatório agrupado (com condutores e documentos) e detalhe
 * Só leitura: o relatório não grava nada.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');

module.exports = { tabelas, regras, catalogo, consulta };
