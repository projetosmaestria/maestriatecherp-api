/*
 * Venda e Faturamento > Vendas > Notas Fiscais de Serviço Qive (SAX desktop: _Shared/integracoes/Qive/
 * uFrmPesquisaNFSeQive.pas e uIntegracaoQive.pas, permissão 433.116).
 *   tabelas.js   tipos (papel da empresa na NFS-e) e limites
 *   regras.js    filtros, resumo da NFS-e pelo XML (padrão nacional e ABRASF) e busca/ordem/página (puras)
 *   catalogo.js  colunas da grid
 *   consulta.js  empresas ativas, lista guardada, prévia e XML
 *   ../qive      cliente da API da Qive, memória das consultas e empresas ativas (comuns às telas da Qive)
 * O desktop não fatura NFS-e (o "Faturar selecionados" está desligado no código) nem cruza com as notas do SAX
 * (cad_nf não guarda a chave da NFS-e): a tela só consulta.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');

module.exports = {
	tabelas, regras, catalogo, opcoes: consulta.opcoes, listar: consulta.listar, detalhe: consulta.detalhe, xml: consulta.xml, memoria: consulta.memoria,
};
