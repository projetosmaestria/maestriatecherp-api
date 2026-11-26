/*
 * Venda e Faturamento > Vendas > Conhecimentos de Transporte Qive (SAX desktop: _Shared/integracoes/Qive/
 * uFrmPesquisaCTeQive.pas e uIntegracaoQive.pas, permissão 433.115).
 *   tabelas.js   tipos (tomador ou não), situações no SAX, tomadores, modais e limites
 *   regras.js    filtros, resumo do CT-e pelo XML, busca/ordem/página e a conferência do faturamento (puras)
 *   catalogo.js  colunas da grid
 *   consulta.js  empresas ativas, lista guardada com o faturamento no SAX, prévia com a conferência e XML
 *   ../qive      cliente da API da Qive, memória das consultas e empresas ativas (comuns às telas da Qive)
 * O "Faturar selecionados" continua no SAX desktop: ele grava a nota de entrada pela tela de NF do desktop, que o
 * SAX Web ainda não tem. A prévia mostra o que impediria o faturamento (os cadastros que o desktop confere).
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');

module.exports = {
	tabelas, regras, catalogo, opcoes: consulta.opcoes, listar: consulta.listar, detalhe: consulta.detalhe, xml: consulta.xml, memoria: consulta.memoria,
};
