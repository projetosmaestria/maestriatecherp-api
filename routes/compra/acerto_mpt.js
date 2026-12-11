var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var mpt = require("../../controllers/compra/acerto_mpt");

/* GET listagem da tela Acertos MPT (movimentos de mercadoria em poder de terceiros) */
router.get('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	// #swagger.description = 'cli_for (C | F), texto, origem (acerto | nota), ent_sai (E | S), situacao (nota | normal | estornado | estorno), cod_cli_for, produto, data_inicial, data_final, codigos (1,2,3), avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1. Permissão 324.01.'
	mpt.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	mpt.filtros(req, res);
});

/* GET saldo por cliente/fornecedor e produto */
router.get('/saldos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	// #swagger.description = 'cli_for (C | F), texto, cod_cli_for, produto, saldo (com | todos; padrão: só com saldo), ordem, offset, limit (-1 = todos). Permissão 324.01.'
	mpt.saldos(req, res);
});

/* GET dados dos produtos para as linhas do Novo acerto */
router.get('/produtos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	// #swagger.description = 'cli_for, cod_cli_for, produtos (1,2,3): unidade base, saldo MPT do cliente/fornecedor, inativo, Movimenta M.P.T. e controle de lote. Permissão 324.01.'
	mpt.produtos(req, res);
});

/* GET movimento (visualização) */
router.get('/:codigo/resumo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	mpt.detalhe(req, res);
});
router.get('/:codigo', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	// #swagger.description = 'Movimento com o saldo atual do cliente/fornecedor no produto e o estorno (estorno_de / estornado_por). Permissão 324.01.'
	mpt.detalhe(req, res);
});

/* POST novo acerto */
router.post('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	// #swagger.description = '{ cli_for, cod_cli_for, data, historico, acertar_estoque, setor, itens: [{ produto, ent_sai, quantidade }] }: um movimento por linha, tudo ou nada; com acertar_estoque grava também o acerto de estoque (049.02). Permissão 324.02.'
	mpt.criar(req, res);
});

/* POST estorno: novo acerto no sentido oposto */
router.post('/:codigo/estornar', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	// #swagger.description = '{ motivo }: grava um acerto no sentido oposto com o histórico "Estorno do acerto N: motivo". Só acertos manuais. Permissão 324.02.'
	mpt.estornar(req, res);
});

module.exports = router;
