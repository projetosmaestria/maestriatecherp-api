var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var mpt = require("../../controllers/compra/acerto_mpt");

/* GET listagem da tela Acertos MPT (movimentos de mercadoria em poder de terceiros) */
router.get('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	// #swagger.description = 'cli_for (C | F), texto, origem (acerto | nota), ent_sai (E | S), situacao (nota | normal | estornado | estorno), cod_cli_for, produto, data_inicial, data_final, codigos (1,2,3), avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1. Permissão 324.01 ou 325.01.'
	mpt.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	mpt.filtros(req, res);
});

/* GET saldos por cliente/fornecedor e produto, por cliente/fornecedor ou por produto */
router.get('/saldos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	// #swagger.description = 'agrupar (par | terceiro | produto), cli_for (C | F | vazio = os dois), os filtros da listagem (texto, origem, ent_sai, situacao, cod_cli_for, produto, avancado), data_inicial (saldo anterior a ela), data_final (saldo até ela), saldo (com | positivo | negativo | zerado | todos; padrão: com saldo), ordem, offset, limit (-1 = todos). Devolve total, totais e os valores pelo custo médio (009.11 ou 325.02) e pelo valor unitário (325.03). Permissão 324.01 ou 325.01.'
	mpt.saldos(req, res);
});

/* GET extrato: saldo anterior, movimentos com o saldo corrido e saldo final por cliente/fornecedor e produto */
router.get('/extrato', verificarjwt, (req, res) => {
	// #swagger.tags = ['Acertos MPT']
	// #swagger.description = 'Os filtros de /acerto_mpt/saldos; data_inicial e data_final delimitam os movimentos listados. Grupos (cliente/fornecedor + produto com movimento no período) paginados por offset e limit (padrão 20; -1 = todos e sem o limite de 500 movimentos por grupo). Permissão 324.01 ou 325.01.'
	mpt.extrato(req, res);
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
