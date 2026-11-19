/*
 * Venda e Faturamento > Vendas > Notas Fiscais Qive (SAX desktop: _Shared/integracoes/Qive/uFrmPesquisaNFeQive.pas e
 * uIntegracaoQive.pas, permissão 433.109).
 *   tabelas.js       tipos de nota (papel da empresa), situações no SAX e limites
 *   regras.js        filtros, resumo da nota pelo XML, busca/ordem/página e a busca de produto do desktop (puras)
 *   cliente_qive.js  chamadas à API da Qive (chaves da empresa em principal.integracao_qive)
 *   memoria.js       consulta guardada por alguns minutos (a grid, a exportação e a prévia usam a mesma)
 *   consulta.js      empresas ativas, lista com a nota no SAX e o fornecedor, prévia com a conferência, XML e DANFE
 * O "Faturar selecionados" continua no SAX desktop: ele grava a nota de entrada pela tela de NF do desktop, que o
 * SAX Web ainda não tem. A prévia mostra o que impediria o faturamento (fornecedor e produtos sem cadastro).
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');

module.exports = {
	tabelas, regras, catalogo, opcoes: consulta.opcoes, empresasAtivas: consulta.empresasAtivas, listar: consulta.listar,
	detalhe: consulta.detalhe, xml: consulta.xml, danfePdf: consulta.danfePdf, memoria: consulta.memoria,
};
