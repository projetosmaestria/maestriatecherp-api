/*
 * Venda e Faturamento > Vendas > Formar lote (lotes de orçamentos/pedidos de venda; SAX desktop: VENDAS/LotesPedVenda.pas,
 * CadLotePedVenda.pas, form_cadastro/uFrmConfirmarPedidosLotePedido.pas e RelLotePedVenda.pas, permissão 331).
 *   tabelas.js   situações do lote e do pedido e o que cada situação permite
 *   regras.js    conferência dos dados, dos filtros da busca de pedidos e das confirmações (funções puras)
 *   catalogo.js  filtro avançado e colunas da grid
 *   consulta.js  estrutura do banco, listagem, lote completo, busca de pedidos para formar e dados do relatório
 *   gravacao.js  gravar (lote + pedidos), confirmar, estornar, fechar, reabrir e excluir (transação)
 * A separação dos produtos pelo leitor e a reserva de endereços do armazém (WMS) continuam no desktop.
 */
const tabelas = require('./tabelas');
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	tabelas, regras, catalogo, estrutura: consulta.estrutura, listar: consulta.listar, ler: consulta.ler, pedidosDisponiveis: consulta.pedidosDisponiveis,
	relatorio: consulta.relatorio, gravar: gravacao.gravar, confirmar: gravacao.confirmar, mudarSituacao: gravacao.mudarSituacao, excluir: gravacao.excluir,
};
