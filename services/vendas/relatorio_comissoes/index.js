/*
 * Relatórios gerenciais > Comissões (SAX desktop VENDAS/RelComiss.pas, TForm_RelComis, permissão 365.01): as comissões a
 * pagar (comis_pgto) por vendedor, com os filtros e as opções do desktop.
 *   tabelas.js   permissões, ordens, bases, períodos e limites
 *   regras.js    filtros e opções conferidos, grupos por vendedor com os totais e o texto dos filtros (funções puras)
 *   consulta.js  opções da tela, lista com os totais, relatório (PDF) e planilha, sobre a base SQL do Gerenciador
 * Os itens de cada comissão vêm de services/vendas/comissao_itens_relatorio.js (o mesmo do Gerenciador). Os relatórios
 * especiais (FastReport) do desktop não migram.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const consulta = require('./consulta');

module.exports = { tabelas, regras, opcoesTela: consulta.opcoesTela, listar: consulta.listar, relatorio: consulta.relatorio, planilha: consulta.planilha };
