/*
 * Venda e Faturamento > Vendas > Conhecimentos de Transporte Qive (SAX desktop: _Shared/integracoes/Qive/
 * uFrmPesquisaCTeQive.pas e uIntegracaoQive.pas, permissão 433.115).
 *   tabelas.js   tipos (tomador ou não), situações no SAX, tomadores, modais e limites
 *   regras.js    filtros, resumo do CT-e pelo XML, busca/ordem/página e a conferência do faturamento (puras)
 *   catalogo.js  colunas da grid
 *   consulta.js  empresas ativas, lista guardada com o faturamento no SAX, prévia com a conferência e XML
 *   ../qive      cliente da API da Qive, memória das consultas e empresas ativas (comuns às telas da Qive)
 *   lancamento.js  "Faturar selecionados": os CT-e viram notas de frete (services/compra/documento_recebido/cte.js)
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const lancamento = require('./lancamento');

module.exports = {
	tabelas, regras, catalogo, opcoes: consulta.opcoes, listar: consulta.listar, detalhe: consulta.detalhe, xml: consulta.xml, memoria: consulta.memoria,
	conferirLancamento: lancamento.conferir, lancar: lancamento.lancar,
};
