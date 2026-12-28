/*
 * Venda e Faturamento > Vendas > Notas Fiscais Qive (SAX desktop: _Shared/integracoes/Qive/uFrmPesquisaNFeQive.pas e
 * uIntegracaoQive.pas, permissão 433.109).
 *   tabelas.js       tipos de nota (papel da empresa), situações no SAX e limites
 *   regras.js        filtros, resumo da nota pelo XML, busca/ordem/página e a busca de produto do desktop (puras)
 *   ../qive          cliente da API da Qive, memória das consultas e empresas ativas (comuns às telas da Qive)
 *   consulta.js      empresas ativas, lista com a nota no SAX e o fornecedor, prévia com a conferência, XML e DANFE
 * "Faturar selecionados": cada nota abre na tela da nota de entrada com o XML da Qive (consulta.entrada), que segue a
 * conferência de sempre (services/compra/xml_nota). A prévia mostra o que falta no cadastro.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');

module.exports = {
	tabelas, regras, catalogo, opcoes: consulta.opcoes, empresasAtivas: consulta.empresasAtivas, listar: consulta.listar,
	detalhe: consulta.detalhe, entrada: consulta.entrada, xml: consulta.xml, danfePdf: consulta.danfePdf, memoria: consulta.memoria,
};
