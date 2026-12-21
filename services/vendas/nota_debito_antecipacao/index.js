/*
 * Nota de débito de pagamento antecipado (Reforma Tributária 2027, chamado 52508).
 *
 *   regras       regras puras (prazo, rateio pelos itens do pedido, CFOP, motivo)
 *   parametros   estrutura instalada e parâmetros da empresa (início, transação, série)
 *   registro     pendência criada pela antecipação (baixa, link de pagamento, crédito manual) e o estorno
 *   faturamento  nota de venda do pedido: referencia a nota de débito emitida ou dispensa a pendente
 *   emissao      emitir (pela nota de saída), dispensar e cancelar
 *   consulta     lista, detalhe e resumo da tela Vendas > Notas de débito de antecipações
 *   catalogo     filtro avançado e colunas da grid
 *   aviso_cron   aviso diário do prazo no sino
 * Script do banco: scripts_banco/script_nota_debito_antecipado.sql.
 */
module.exports = {
	regras: require('./regras'),
	parametros: require('./parametros'),
	registro: require('./registro'),
	faturamento: require('./faturamento'),
	emissao: require('./emissao'),
	consulta: require('./consulta'),
	catalogo: require('./catalogo'),
};
