/*
 * Planilhas de emplacamento (tela feita para a Tagliari, sem equivalente no SAX desktop): veículos emplacados por mês, com o
 * proprietário, para a equipe de vendas acompanhar cada um (pendente, vendido ou perdido).
 *   regras.js      colunas da planilha, conferência da linha e do acompanhamento (funções puras)
 *   catalogo.js    expressões SQL, filtro avançado e colunas da grid
 *   consulta.js    listagem, registro completo e listas; o vendedor só vê as suas sub-regiões
 *   importacao.js  conferência e gravação da planilha
 *   gravacao.js    acompanhamento de um ou de vários emplacamentos
 */
const consulta = require('./consulta');
const importacao = require('./importacao');

module.exports = {
	regras: require('./regras'), catalogo: require('./catalogo'), listar: consulta.listar, ler: consulta.ler, opcoes: consulta.opcoes,
	alterar: require('./gravacao').alterar, conferir: importacao.conferir, paraTela: importacao.paraTela, importar: importacao.importar,
};
