var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var acertos = require("../../controllers/compra/acerto_estoque");

/* GET listagem da tela Acertos de estoque */
router.get('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos de estoque']
	// #swagger.description = 'texto, setor, ent_sai (E | S), usuario, produto, situacao (normal | estornado | estorno), data_inicial, data_final, itens (1,2,3), avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1. Permissão 049.01.'
	acertos.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos de estoque']
	acertos.filtros(req, res);
});

/* GET setores em que o usuário pode lançar acerto */
router.get('/setores', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos de estoque']
	// #swagger.description = 'Setores ativos das empresas liberadas ao usuário (e só os setores vinculados a ele, quando tem). Permissão 049.01.'
	acertos.setores(req, res);
});

/* GET dados dos produtos para as linhas do Novo acerto */
router.get('/produtos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos de estoque']
	// #swagger.description = 'setor, produtos (1,2,3): unidade padrão de entrada e de saída, saldo no setor, controle de lote, inativo e bloqueio de balanço. Permissão 049.01.'
	acertos.produtos(req, res);
});

/* GET produtos de uma grade (Carregar grade) */
router.get('/grade/:id', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos de estoque']
	acertos.grade(req, res);
});

/* GET relatório analítico ou sintético */
router.get('/relatorio', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos de estoque']
	// #swagger.description = 'tipo (analitico | sintetico) e os filtros da listagem. Valorização (custo médio e último custo) só com 009.11. Permissão 049.03.'
	acertos.relatorio(req, res);
});

/* GET acerto (prévia e visualização) */
router.get('/:item/resumo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos de estoque']
	acertos.detalhe(req, res);
});
router.get('/:item', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos de estoque']
	// #swagger.description = 'Acerto com os lotes, o saldo atual do produto no setor e o estorno (estorno_de / estornado_por). Permissão 049.01.'
	acertos.detalhe(req, res);
});

/* POST novo acerto */
router.post('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos de estoque']
	// #swagger.description = '{ setor, historico, itens: [{ produto, ent_sai, quantidade, lotes, da_grade, grade }] }: um acerto por linha com quantidade, tudo ou nada, pela rotina única de estoque. Permissão 049.02.'
	acertos.criar(req, res);
});

/* POST estorno: novo acerto no sentido oposto */
router.post('/:item/estornar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos de estoque']
	// #swagger.description = '{ motivo, lotes }: grava um acerto no sentido oposto com o histórico &quot;Estorno do acerto N: motivo&quot;. Permissão 049.02.'
	acertos.estornar(req, res);
});

module.exports = router;
