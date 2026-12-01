/*
 * Venda e Faturamento > CT-e > Relatório CTE (SAX desktop: TFrm_RelatorioCTE, relatorioCTE.fr3 e a planilha Excel).
 *   tabelas.js   situações, tipos, modais, serviços, papéis do cliente e as origens (tomador e CT-e)
 *   regras.js    filtros, condições, descrição dos filtros e totais por empresa (puras)
 *   catalogo.js  colunas da grid
 *   consulta.js  estrutura do banco, opções, lista, relatório agrupado e detalhe do CT-e
 * Só leitura: o relatório não grava nada.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');

module.exports = { tabelas, regras, catalogo, opcoes: consulta.opcoes, listar: consulta.listar, relatorio: consulta.relatorio, detalhe: consulta.detalhe };
