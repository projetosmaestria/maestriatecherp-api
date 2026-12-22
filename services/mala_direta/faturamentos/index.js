/*
 * Mala direta de faturamentos (Utilitários > Etiquetas > 112 - Faturamentos no desktop, TForm_EtiqFatur): filtros e
 * listagem das notas. O PDF (etiqueta de envio, DANFE simplificado ou modelo do cliente) sai pelo motor de etiquetas (origem
 * FATURAMENTO, services/etiquetas/).
 */
const { LOCALIDADES, SIM_NAO, ORDENS, filtros } = require('./regras');
const { listar, opcoes } = require('./consulta');

module.exports = { LOCALIDADES, SIM_NAO, ORDENS, filtros, listar, opcoes };
