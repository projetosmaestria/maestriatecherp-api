var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var movimentacao = require("../../controllers/compra/movimentacao_estoque");
var filtros = require("../../controllers/compra/movimentacao_estoque_filtros");

/* GET indicadores do painel (posição do estoque, estoque real e movimentações do período) */
router.get('/resumo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Movimentação de estoque']
	// #swagger.description = 'Filtros: filial, setor, produto, produtos (vários: 1,2,3), tipo, ent_sai (E = entrada, S = saída, X = não movimentou estoque), data_inicial, data_final (AAAA-MM-DD), graficos (valor_setor, saidas_grupo: gráficos opcionais do painel). Permissão 051.01 (051 - Produtos nos setores).'
	movimentacao.resumo(req, res);
});

/* GET posição por produto */
router.get('/produtos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Movimentação de estoque']
	// #swagger.description = 'Mesmos filtros do resumo + situacao (positivo, negativo, zerado, real_negativo, abaixo_minimo, movimentados, todos), ativo (S/N), texto, ordem, offset, limit (-1 = todos), avancado (filtro avançado em JSON; 422 se inválido), colunas (a,b,c de GET /grid_preferencia/estoque_posicao), codigos (1,2,3: só esses produtos, ex.: exportar os selecionados), somente_total=1.'
	movimentacao.produtos(req, res);
});

/* GET movimentações do período */
router.get('/movimentos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Movimentação de estoque']
	// #swagger.description = 'Mesmos filtros do resumo + texto, ordem, offset, limit (-1 = todos), avancado (filtro avançado em JSON; 422 se inválido), colunas (a,b,c de GET /grid_preferencia/estoque_movimentos), codigos (1,2,3: só essas movimentações, pelo código da linha de mvto_produtos devolvido em data[].codigo), somente_total=1.'
	movimentacao.movimentos(req, res);
});

/* GET catálogo do filtro avançado (campos, operadores, opções e filtros prontos) de cada grid */
router.get('/filtros/:visao', verificarjwt, (req, res) => {
	// #swagger.tags = ['Movimentação de estoque']
	// #swagger.description = 'visao = produtos (posição por produto: cadastro do produto + campos calculados) ou movimentos (movimento + produto). Campos de custo vêm com &quot;bloqueado&quot; sem a permissão 009.11.'
	filtros.catalogo(req, res);
});

/* GET tipos de movimento e fórmula do estoque real */
router.get('/opcoes', verificarjwt, (req, res) => {
	// #swagger.tags = ['Movimentação de estoque']
	movimentacao.opcoes(req, res);
});

module.exports = router;
