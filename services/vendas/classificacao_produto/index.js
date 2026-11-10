/*
 * Venda e Faturamento > Produtos > Classificação de produtos (SAX desktop: _Shared/uConsultaClassificacaoProdutos.pas e
 * CadClassificacaoProdutos.pas, permissão 009.41). Os produtos apontam para a classificação em cad_prod.CLASSIFICACAO_ID.
 *   regras.js    máscara, níveis, próximo código, ajuste de estrutura e conferência (funções puras)
 *   catalogo.js  expressões SQL, filtro avançado e colunas da grid
 *   consulta.js  listagem (árvore), classificação completa, uso e sugestão de código
 *   gravacao.js  gravar, inativar/reativar e o ajuste de estrutura
 */
const regras = require('./regras');
const catalogo = require('./catalogo');
const consulta = require('./consulta');
const gravacao = require('./gravacao');

module.exports = {
	regras, catalogo, listar: consulta.listar, ler: consulta.ler, sugerir: consulta.sugerir,
	gravar: gravacao.gravar, mudarSituacao: gravacao.mudarSituacao, previaAjuste: gravacao.previaAjuste, aplicarAjuste: gravacao.aplicarAjuste,
};
