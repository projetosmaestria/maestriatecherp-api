/*
 * Financeiro > Movimentação > Descontos de duplicatas (SAX desktop: DescDuplicatas.pas, CadDescDuplicatas.pas,
 * CancelarDescDuplicata.pas e o estorno do cancelamento em u_consultaReceber.pas).
 *   calculo.js     juros por título, % mensal, totais e prazo médio (sem banco)
 *   consulta.js    listagem, detalhe e títulos disponíveis
 *   gravacao.js    novo, alterar e excluir (aberto)
 *   efetivacao.js  efetuar, estornar, excluir (com estorno), cancelar o desconto do título e estornar o cancelamento
 */
module.exports = {
	...require('./comum'),
	calculo: require('./calculo'),
	consulta: require('./consulta'),
	gravacao: require('./gravacao'),
	efetivacao: require('./efetivacao'),
};
