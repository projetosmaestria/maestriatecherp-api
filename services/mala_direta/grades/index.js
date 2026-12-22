/*
 * Mala direta de grades (Utilitários > Etiquetas > 018 - Grades no desktop, TForm_EtiqGrades): filtros, listagem (cadastro
 * ou as grades de um orçamento, pedido ou faturamento) e as linhas da etiqueta. O PDF sai pelo motor de etiquetas (origem
 * GRADE, services/etiquetas/).
 */
const { ORIGENS, ORDENS, SITUACOES, INDEXADOS, filtros, registroDaGeracao } = require('./regras');
const { listar, linhaAvulsa, linhasDaEtiqueta, opcoes } = require('./consulta');

module.exports = { ORIGENS, ORDENS, SITUACOES, INDEXADOS, filtros, registroDaGeracao, listar, linhaAvulsa, linhasDaEtiqueta, opcoes };
