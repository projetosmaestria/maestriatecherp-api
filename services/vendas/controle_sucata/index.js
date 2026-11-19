/*
 * Venda e Faturamento > Vendas > Controle de Sucata (SAX desktop: TFrmConsultaControleSucata, permissão 718).
 *   tabelas.js   tipos de documento, movimentos, aceites, datas e permissões
 *   regras.js    filtros, condições da lista, saldo corrido em quantidade, lançamento direto e o que cada um permite (puras)
 *   catalogo.js  colunas da grid
 *   consulta.js  opções e cotação, vendedores, cliente, lista com saldo anterior e corrido, detalhe com os títulos
 *   gravacao.js  lançamento direto (incluir, alterar, excluir), vencimento e aceite
 * Os lançamentos de faturamento são gerados pela NF (TControleSucataUtils). A geração do financeiro (conta a pagar ou
 * a receber) e o relatório FastReport continuam no SAX desktop.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo,
	usuarioDaTela: consulta.usuarioDaTela, opcoes: consulta.opcoes, vendedores: consulta.vendedores, cliente: consulta.cliente,
	listar: consulta.listar, detalhe: consulta.detalhe,
	gravar: gravacao.gravar, excluir: gravacao.excluir, alterarVencimento: gravacao.alterarVencimento, aplicar: gravacao.aplicar,
};
