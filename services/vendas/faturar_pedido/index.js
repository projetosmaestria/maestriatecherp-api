/*
 * Faturar o pedido de venda pela API (etapa 1 do faturamento de saída, 05/12/2026; levantamento e decisões em
 * docs/faturamento_saida/01_faturar_pedido.md). Serviço único: a tela de pedidos do SAX Web (e, depois, o aplicativo)
 * passam por aqui.
 *   regras.js    regras puras (quantidade, parcelas, documento, situação)
 *   dados.js     leitura do pedido, da transação, da série e dos parâmetros
 *   previa.js    GET /pedidos_venda/:id/faturar (o que a janela mostra)
 *   gravacao.js  POST /pedidos_venda/:id/faturar (grava a nota numa transação)
 *   estorno.js   exclusão da nota: devolve ao pedido (usado por services/financeiro/faturamento_exclusao.js)
 * Etapa 3 (06/12/2026, docs/faturamento_saida/03_varios_pedidos.md): previa e faturar aceitam vários pedidos do mesmo
 * cliente numa nota, pelo mesmo núcleo; o estorno já devolve todos os pedidos ligados à nota (pedidos_nf).
 */
const regras = require('./regras');
const previa = require('./previa');
const gravacao = require('./gravacao');
const estorno = require('./estorno');

module.exports = {
	regras, previa: previa.montar, faturar: gravacao.faturar, ErroFaturar: gravacao.ErroFaturar,
	PERMISSAO_LIBERAR_CREDITO: gravacao.PERMISSAO_LIBERAR_CREDITO, devolverPedidos: estorno.devolverPedidos,
	LIMITE_PEDIDOS: regras.LIMITE_PEDIDOS,
};
