/*
 * Mala direta de séries/lotes (Utilitários > Etiquetas > 349 - Série/Lotes no desktop, TForm_EtiqSeriesLotes): filtros,
 * listagem (cadastro ou as séries/lotes de um orçamento, pedido, faturamento ou lote de montagem) e as linhas da etiqueta.
 * O PDF sai pelo motor de etiquetas (origem SERIE_LOTE, services/etiquetas/).
 */
const { ORIGENS, ORDENS, SITUACOES, INDEXADOS, filtros, registroDaGeracao } = require('./regras');
const { listar, linhaAvulsa, linhasDaEtiqueta, opcoes, opcoesDoProduto, precos } = require('./consulta');

module.exports = { ORIGENS, ORDENS, SITUACOES, INDEXADOS, filtros, registroDaGeracao, listar, linhaAvulsa, linhasDaEtiqueta, opcoes, opcoesDoProduto, precos };
