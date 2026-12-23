var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var lotes = require("../../controllers/compra/lote_serie");

/* GET listagem da tela Lotes e séries */
router.get('/', verificarjwt, (req, res) => {
	// #swagger.tags = ['Lotes e séries']
	// #swagger.description = 'texto, produto, setor, saldo (com_saldo | zerado | todos; padrão com_saldo), validade (vencido | a_vencer | valido | sem_validade), divergencia=S, avancado, colunas, ordem, offset, limit (-1 = todos), somente_total=1. Permissão 051.03.'
	lotes.index(req, res);
});

/* GET catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
	// #swagger.tags = ['Lotes e séries']
	lotes.filtros(req, res);
});

/* GET divergências: saldo do produto no setor × soma dos lotes */
router.get('/divergencias', verificarjwt, (req, res) => {
	// #swagger.tags = ['Lotes e séries']
	// #swagger.description = 'Produtos com &quot;Controla lote/série&quot; em que o saldo do setor é diferente da soma dos lotes (setores das empresas liberadas). Permissão 051.03.'
	lotes.divergencias(req, res);
});

/* GET saldo por lote do produto (ordem FEFO) */
router.get('/saldos', verificarjwt, (req, res) => {
	// #swagger.tags = ['Lotes e séries']
	// #swagger.description = 'produto (obrigatório), setor (saldo do setor; sem ele, de todos), com_saldo=1 (só lotes com saldo). Ordem FEFO: validade mais próxima primeiro, sem validade no fim. Devolve vencido e dias_para_vencer. Com o setor e orcamento (pedido) ou producao (ordem de produção, com o item do empenho em item), saldo é o disponível para ele: desconta o separado em outros pedidos e em outras ordens abertas (saldo_setor e reservado_outros trazem as partes; na ordem, os pedidos só entram com separacao=1, e separado é o que ela já separou para o item).'
	lotes.saldos(req, res);
});

/* GET rastreio do lote/série */
router.get('/:id/rastreio', verificarjwt, (req, res) => {
	// #swagger.tags = ['Lotes e séries']
	// #swagger.description = 'Cadastro do lote/série, saldo por setor e movimentos (nota, fornecedor/cliente, data, quantidade, setor). Permissão 051.03.'
	lotes.rastreio(req, res);
});

module.exports = router;
