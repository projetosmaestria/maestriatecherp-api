/*
 * Financeiro > Recebimentos > Cheques recebidos (SAX desktop: FINANCEIRO/CHEQUES.pas, permissão 103).
 *   regras.js      situações, alíneas, o que cada situação permite, banco e leitura do CMC7 (funções puras)
 *   catalogo.js    expressões SQL, filtro avançado e colunas da grid
 *   consulta.js    listagem, cheque, origem/destino, relatório e conferência de repetidos
 *   gravacao.js    novo, alterar e excluir
 *   ocorrencias.js devolução / substituição, desfazer substituição e trocar no caixa
 *   rgbsys.js      exportação no layout RGBsys (arquivo TXT, permissão 103.09)
 * Os cheques da baixa de recebimentos são gravados pela baixa (services/financeiro/baixa/cheque.js).
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');
const ocorrencias = require('./ocorrencias');
const rgbsys = require('./rgbsys');

module.exports = {
	regras, catalogo, rgbsys,
	listar: consulta.listar, relatorio: consulta.relatorio, ler: consulta.ler, origemDestino: consulta.origemDestino, contas: consulta.contas,
	novo: gravacao.novo, alterar: gravacao.alterar, excluir: gravacao.excluir, empresaNoCheque: gravacao.empresaNoCheque,
	devolver: ocorrencias.devolver, desfazer: ocorrencias.desfazer, trocar: ocorrencias.trocar,
};
