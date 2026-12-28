/*
 * Venda e Faturamento > Vendas > Conta Corrente do Vendedor (SAX desktop: TFrmConsultaContaCorrenteVendedor,
 * permissão 464).
 *   tabelas.js   tipos de documento, movimentos, aceites, datas e permissões
 *   regras.js    filtros, condições da lista, saldo corrido, lançamento direto e o que cada lançamento permite (puras)
 *   catalogo.js  colunas da grid
 *   consulta.js  usuário da tela e escopo de vendedores, lista com saldo anterior e corrido, detalhe
 *   gravacao.js  lançamento direto (incluir, alterar, excluir), aceite e verificação financeira com o saldo do vendedor
 *   faturamento.js e faturamento_calculo.js  lançamento da nota ao faturar e o estorno ao cancelar ou excluir
 * O recálculo (regera os lançamentos dos faturamentos) e os relatórios FastReport continuam no SAX desktop.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo,
	usuarioDaTela: consulta.usuarioDaTela, opcoes: consulta.opcoes, filtros: consulta.filtros, vendedores: consulta.vendedores, vendedor: consulta.conferirVendedor, listar: consulta.listar, detalhe: consulta.detalhe,
	gravar: gravacao.gravar, excluir: gravacao.excluir, aplicar: gravacao.aplicar,
};
