/*
 * Venda e Faturamento > Relatórios gerenciais > Relatório Gerenciador de Faturamento (SAX desktop: TRel_NotasFiscais,
 * VENDAS/RELNOTASFISCAIS.pas, aberto pelo menu e pelo botão Relatórios do Gerenciador de faturamentos).
 *   tabelas.js   listas fixas do desktop (tipos, situações, ordens, agrupamentos, detalhes, planilhas) e limites
 *   regras.js    filtros, condições, ordem, nomes, descrição dos filtros e totais (puras)
 *   consulta.js  opções, lista com totais, relatório com os detalhes de cada nota e as linhas das planilhas
 * Só leitura: o relatório não grava nada.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');

module.exports = {
	tabelas, regras, opcoes: consulta.opcoes, subgrupos: consulta.subgrupos, listar: consulta.listar, relatorio: consulta.relatorio, planilha: consulta.planilha,
};
