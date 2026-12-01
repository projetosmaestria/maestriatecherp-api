const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const emprestimo = require('../../controllers/financeiro/emprestimo');

/* Financeiro > Movimentação > Financiamentos/empréstimos (Emprestimo.pas do desktop, permissão 124.01). */

router.get('/parcelas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Financiamentos e empréstimos']
	   #swagger.description = `Sugestão de parcelas e prazo médio (GeraParcelas do desktop): documento, total, quantidade, dias_primeira, intervalo e data_lancamento. Exige 124.01 (403).` */
	emprestimo.parcelas(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Financiamentos e empréstimos']
	   #swagger.description = `Efetua o financiamento/empréstimo em transação única: lança o crédito na conta destino (atualizando SALDO_SISTEMA),
	   lança os juros (C + D sem alterar saldo) na conta caixa padrão quando juros > 0 e gera as parcelas em aberto em ct_pagar.
	   Exige 124.01 (403). Responde 422 com a lista de problemas, 404 para filial não liberada, 403 para conta movimento não liberada e 409 para bloqueio de gatilho. Registra auditoria.` */
	emprestimo.efetuar(req, res);
});

module.exports = router;
