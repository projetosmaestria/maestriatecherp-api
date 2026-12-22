/*
 * Mala direta de veículos (Utilitários > Etiquetas > 318 - Veículos no desktop, TForm_EtiqVeiculos): filtros, listagem e os
 * veículos da etiqueta. O PDF sai pelo motor de etiquetas (origem VEICULO, services/etiquetas/).
 */
const { PESSOAS, ATIVOS, COMBUSTIVEIS, ORDENS, filtros } = require('./regras');
const { listar, linhasDaEtiqueta, opcoes } = require('./consulta');

module.exports = { PESSOAS, ATIVOS, COMBUSTIVEIS, ORDENS, filtros, listar, linhasDaEtiqueta, opcoes };
