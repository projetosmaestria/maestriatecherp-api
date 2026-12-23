/*
 * Financeiro > Pagamentos > Cheques emitidos (SAX desktop: FINANCEIRO/ChequesEmitidos.pas, permissão 117).
 *   regras.js      situações, alíneas e o que cada situação permite (funções puras)
 *   catalogo.js    expressões SQL, filtro avançado e colunas da grid
 *   consulta.js    listagem, cheque, folhas em branco, contas, destino e relatório
 *   gravacao.js    novo, alterar, excluir e cancelar
 *   ocorrencias.js descontar, devolução e reapresentação
 * Impressão do cheque, com o texto configurado na conta: services/financeiro/cheque_impressao.js.
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const ocorrencias = require('./ocorrencias');

module.exports = {
	regras, catalogo,
	listar: consulta.listar, relatorio: consulta.relatorio, ler: consulta.ler, folhas: consulta.folhas, contas: consulta.contas,
	destinos: async (codigo) => (await consulta.destinosDe([codigo])).get(Number(codigo)) || [],
	novo: gravacao.novo, alterar: gravacao.alterar, excluir: gravacao.excluir, cancelar: gravacao.cancelar,
	descontar: ocorrencias.descontar, devolver: ocorrencias.devolver, reapresentar: ocorrencias.reapresentar,
};
