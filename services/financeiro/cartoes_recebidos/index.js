/*
 * Cartões recebidos (Financeiro > Cartões recebidos > Movimento e Conciliação; SAX desktop Cartoes.pas,
 * ConciliaCartao.pas, CADCARTAO.pas, uAlteraNSU.pas, uAlteraCodigoAutorizacao.pas e uFrmAlteraCartaoRecebido.pas).
 *
 *   catalogo.js  colunas da grid, filtro avançado e ordenações
 *   regras.js    regras puras (taxa/líquido, pedidos da tela, o que cada lançamento permite)
 *   consulta.js  leituras (listagem, um lançamento, títulos de origem, opções)
 *   gravacao.js  conciliar, estornar, NSU/autorização, trocar cartão, novo e excluir — pelo serviço único de baixa
 */
module.exports = {
	catalogo: require('./catalogo'),
	regras: require('./regras'),
	...require('./consulta'),
	...require('./gravacao'),
};
