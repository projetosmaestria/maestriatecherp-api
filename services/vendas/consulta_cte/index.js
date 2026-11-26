/*
 * Venda e Faturamento > Vendas > Consulta CTE (SAX desktop: VENDAS/forms_consulta/u_consultaCTE.pas, TFRM_ConsultaCTE).
 *   tabelas.js   permissões (033), situações, cancelamento e o que pode ser excluído
 *   regras.js    filtros, WHERE, ordem e os bloqueios da exclusão (puras)
 *   consulta.js  opções, lista, detalhe com as abas do desktop e os XML guardados (fonte do Relatório CTE)
 *   gravacao.js  exclusão do CT-e não transmitido/rejeitado, em transação
 * Transmitir, cancelar, consultar a situação na SEFAZ, carta de correção, DACTE, e-mail, novo e alterar continuam no
 * SAX desktop (usam o ACBr e a tela de cadastro do CT-e).
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = { tabelas, regras, consulta, gravacao };
