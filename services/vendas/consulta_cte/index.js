/*
 * Venda e Faturamento > Vendas > Consulta CTE (SAX desktop: VENDAS/forms_consulta/u_consultaCTE.pas, TFRM_ConsultaCTE).
 *   tabelas.js   permissões (033), situações, cancelamento e o que pode ser excluído
 *   regras.js    filtros, WHERE, ordem e os bloqueios da exclusão (puras)
 *   consulta.js  opções, lista, detalhe com as abas do desktop e os XML guardados (fonte do Relatório CTE)
 *   lote.js      conferência dos CT-e marcados para as operações em lote e a relação de divergências (471)
 *   substituido.js  títulos em aberto do CT-e que foi substituído
 *   gravacao.js  exclusão do CT-e não transmitido/rejeitado, em transação
 * Transmitir, consultar a situação na SEFAZ e o DACTE (services/fiscal/sysnf/cte.js), cancelar e carta de correção
 * (cte_eventos.js) são feitos pelo SysNF, quando a empresa está habilitada para CT-e. E-mail, novo e alterar continuam no
 * SAX desktop.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');
const lote = require('./lote');
const gravacao = require('./gravacao');
const substituido = require('./substituido');

module.exports = { tabelas, regras, consulta, lote, gravacao, substituido };
