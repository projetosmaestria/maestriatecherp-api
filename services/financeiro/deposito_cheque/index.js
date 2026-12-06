/*
 * Financeiro > Recebimentos > Depósitos de cheques (SAX desktop: FINANCEIRO/DepositoCheques.pas e
 * CadDepositoCheques.pas, permissão 126).
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem, depósito com os cheques, cheques disponíveis e relatório
 *   gravacao.js  novo, alterar, efetuar, estornar e excluir
 * A situação de cada cheque segue a tela de cheques recebidos (services/financeiro/cheque_recebido).
 */
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	catalogo,
	listar: consulta.listar, ler: consulta.ler, chequesDisponiveis: consulta.chequesDisponiveis, relatorio: consulta.relatorio,
	novo: gravacao.novo, alterar: gravacao.alterar, efetuar: gravacao.efetuar, estornar: gravacao.estornar, excluir: gravacao.excluir,
};
