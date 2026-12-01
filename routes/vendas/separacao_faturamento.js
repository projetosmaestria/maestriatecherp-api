const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const separacao = require('../../controllers/vendas/separacao_faturamento');

/* Venda e Faturamento > Faturamento > Separação de Faturamento (permissão 370 - Separação de faturamentos). */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Separação de faturamento']
	   #swagger.description = 'Empresas liberadas, transações de saída com produtos, séries, tipos, situações da expedição e da separação e o período inicial (hoje). Exige 370.01.' */
	separacao.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Separação de faturamento']
	   #swagger.description = 'Faturamentos não cancelados de transações de saída com produtos (venda, devolução, transferência e outra). Filtros: texto (placa, nome, número,
	   código do cliente/fornecedor ou pedido), produto (código, descrição, código de barras, referência ou outro código), empresa, de/ate (data de saída; sem nenhum
	   dos dois, hoje), sem_periodo=S, tipo, transacao (empresa-código), serie, expedicao (N,P,I), separacao (N,P,I), ordem, offset, limit (-1 = exportação). Exige 370.01.' */
	separacao.index(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Separação de faturamento']
	   #swagger.description = 'O faturamento com as observações, o faturamento de origem/permuta, os dados da NF-e, os itens (quantidade, expedida, separada e por separar
	   na unidade do item) e as expedições em que está. Exige 370.01.' */
	separacao.detalhe(req, res);
});
router.put('/:id/separacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Separação de faturamento']
	   #swagger.description = 'Grava a separação: itens [{ item, separada }] na unidade do item (limitada ao disponível). Sem nada separado, sai das expedições que aguardam
	   entrega. Recusa o faturamento expedido integralmente. Exige 370.01.' */
	separacao.separar(req, res);
});
router.post('/:id/estorno', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Separação de faturamento']
	   #swagger.description = 'Estorna a situação de expedição do faturamento expedido parcial ou integralmente: sai de todas as expedições (inclusive as entregues),
	   zera o expedido e volta a "não expedido". Exige 370.01.' */
	separacao.estornar(req, res);
});

module.exports = router;
