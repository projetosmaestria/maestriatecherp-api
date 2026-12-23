/*
 * Financeiro > Recebimentos > Links de pagamento (SAX desktop: FINANCEIRO/u_consultaLinkPagamento.pas).
 *   consulta.js     listagem, contagem por situação e detalhe
 *   calculo.js      contas do link (juros, desconto, parcelas do agrupamento), sem banco
 *   gerar.js        geração do link de um título, de vários títulos ou de um orçamento/pedido
 *   gateway.js      criação e situação no XKEY Pagamentos (Increazy)
 *   bbpay.js        criação e situação no BB Pay (Banco do Brasil)
 *   pix_sicredi.js  situação do PIX Sicredi (API Pix V2) e a cobrança
 *   cartao.js       cartão da baixa (automático ou escolhido)
 *   efetivacao.js   situação + efetivação do link pago (baixa, agrupamento, orçamento)
 *   exclusao.js     exclusão do link e envio pelo WhatsApp
 *   comum.js        erros, tabelas e leitura do link
 */
module.exports = {
	...require('./comum'),
	consulta: require('./consulta'),
	gateway: require('./gateway'),
	bbpay: require('./bbpay'),
	pix: require('./pix_sicredi'),
	cartao: require('./cartao'),
	efetivacao: require('./efetivacao'),
	exclusao: require('./exclusao'),
	calculo: require('./calculo'),
	gerar: require('./gerar'),
};
