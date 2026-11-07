var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var recalculos = require('../../controllers/financeiro/recalculos');

router.get('/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Utilitários de recálculo']
	   #swagger.description = `Conferência antes do recálculo (Financeiro > Utilitários do desktop). <b>tipo</b>: clientes (crédito do cliente
	   × soma de cred_clie; crédito liberado acima do saldo), fornecedores (crédito × soma de cred_forn) ou contas (SALDO_SISTEMA e
	   SALDO_CONCILIADO × soma dos lançamentos de mv_conta, só das empresas liberadas). Lista só os registros com diferença; <code>codigo</code>
	   confere um só. Exige 132.01, 133.01 ou 131.01 (403).` */
	recalculos.conferir(req, res);
});

router.post('/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Utilitários de recálculo']
	   #swagger.description = `Recalcula pelos lançamentos os registros com diferença: <code>{ codigos: [...] }</code> (só os marcados) ou
	   <code>{ todos: true }</code>. Grava pelo serviço único de baixa, numa transação, e registra cada alteração no log de auditoria.
	   Devolve os registros alterados com o antes e o depois. Exige 132.01, 133.01 ou 131.01 (403).` */
	recalculos.recalcular(req, res);
});

module.exports = router;
