/*
 * Financeiro > Cartões corporativos (cartão de crédito da empresa, a pagar). Ver cada módulo:
 *   calendario.js   fatura certa pela data e pelo dia de fechamento, parcelas (sem banco)
 *   comum.js        cartão, faturas criadas sob demanda, títulos dos itens, limite
 *   cartoes.js      cadastro do cartão e dos portadores
 *   compras.js      compras (à vista e parceladas), comprovantes e a captura dos títulos com o tipo de pagamento do cartão
 *   faturas.js      fechar, reabrir, encargos/tarifas/estornos, pagar (total ou parcial com saldo) e estornar
 *   conferencia.js  arquivo da fatura do banco (OFX/CSV): cruzamento e lançamento do que veio só no arquivo
 * Baixa: services/financeiro/baixa/cartao_corporativo.js (serviço único). Agrupamento: services/financeiro/agrupamento.js.
 */
module.exports = {
	calendario: require('./calendario'),
	comum: require('./comum'),
	cartoes: require('./cartoes'),
	compras: require('./compras'),
	faturas: require('./faturas'),
	conferencia: require('./conferencia'),
	ErroCartao: require('./comum').ErroCartao,
};
