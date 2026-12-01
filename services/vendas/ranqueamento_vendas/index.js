/*
 * Venda e Faturamento > Vendas > Ranqueamento de Vendas (SAX desktop: VENDAS/forms_consulta/
 * u_dashboardRanqueamentoVendas.pas, permissão 394 - Dashboard de Vendas). Só consulta.
 *   tabelas.js   permissões, visões e parâmetros padrão
 *   regras.js    filtros com as travas das permissões, parâmetros, cor, dias úteis, mínimo e o ranking (puras)
 *   consulta.js  parâmetros do banco, usuário, opções, vendas/devoluções e metas
 * Os parâmetros (frete, devoluções, divisor, casas, mínimo, apelido e transações) vêm da tela do desktop
 * Configurações > Parâmetros de Ranque de Vendas (principal.parametros_ranquevendas e _transacao).
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');

module.exports = { tabelas, regras, consulta };
