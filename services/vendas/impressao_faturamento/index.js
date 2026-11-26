/*
 * Venda e Faturamento > Vendas > Impressão em lote (impressão de faturamentos em lote; SAX desktop:
 * VENDAS/ImpressaoFatur.pas, TForm_ImpressaoFatur; permissão 073).
 *   tabelas.js     modos da lista, tipos de transação e de impressão da série, situações da NF-e
 *   regras.js      leitura dos filtros, da lista a imprimir e o que o SAX Web imprime de cada nota (funções puras)
 *   catalogo.js    filtro avançado e colunas da grid
 *   consulta.js    listagem, opções da tela e os dados de cada nota para imprimir (XML e títulos)
 *   impressao.js   PDF com os DANFEs (e os boletos) e a marcação de impresso
 *   danfe/         leitor do XML da NF-e, dados do DANFE e o desenho do DANFE retrato (pdfkit)
 * A impressão personalizada (séries PE), a DANFSe (DS), o espelho das não transmitidas e os DANFEs simplificado e
 * etiqueta (FastReport) continuam no desktop.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const impressao = require('./impressao');

module.exports = {
	tabelas, regras, catalogo, listar: consulta.listar, opcoes: consulta.opcoes, notasParaImprimir: consulta.notasParaImprimir,
	gerarPdf: impressao.gerarPdf, marcar: impressao.marcar, nomeNota: impressao.nomeNota,
};
