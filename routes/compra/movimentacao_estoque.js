var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var movimentacao = require("../../controllers/compra/movimentacao_estoque");

/* GET indicadores do painel (posição do estoque, estoque real e movimentações do período) */
router.get('/resumo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Movimentação de estoque']
	// #swagger.description = 'Filtros: filial, setor, produto, tipo, ent_sai (E = entrada, S = saída, X = não movimentou estoque), data_inicial, data_final (AAAA-MM-DD). Permissão 051.01 (051 - Produtos nos setores).'
	movimentacao.resumo(req, res);
});

/* GET posição por produto */
router.get('/produtos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Movimentação de estoque']
	// #swagger.description = 'Mesmos filtros do resumo + situacao (positivo, negativo, zerado, real_negativo, abaixo_minimo, movimentados, todos), ativo (S/N), texto, ordem, offset, limit (-1 = todos).'
	movimentacao.produtos(req, res);
});

/* GET movimentações do período */
router.get('/movimentos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Movimentação de estoque']
	// #swagger.description = 'Mesmos filtros do resumo + texto, ordem, offset, limit (-1 = todos).'
	movimentacao.movimentos(req, res);
});

/* GET tipos de movimento e fórmula do estoque real */
router.get('/opcoes', verificarjwt, (req, res) => {
	// #swagger.tags = ['Movimentação de estoque']
	movimentacao.opcoes(req, res);
});

module.exports = router;
