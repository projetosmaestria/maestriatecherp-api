const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const ranqueamento = require('../../controllers/vendas/ranqueamento_vendas');

/* Venda e Faturamento > Vendas > Ranqueamento de Vendas (permissão 394 - Dashboard de Vendas). Só consulta. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Ranqueamento de Vendas']
	   #swagger.description = 'Empresas liberadas, departamentos visíveis, Parâmetros de Ranque de Vendas, o que o usuário pode (394.02 a .05) e o vendedor dele. Exige 394.01.' */
	ranqueamento.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Ranqueamento de Vendas']
	   #swagger.description = `Ranking das vendas: visao (vendedor|departamento), de/ate (data de saída; padrão o mês corrente, e sem 394.05 sempre
	   ele), empresa, vendedor (sem 394.02 sempre o próprio), departamento (sem 394.03 sempre o próprio). Cada linha: posição, bruto, descontos,
	   devoluções, venda líquida, mínimo esperado e se ficou abaixo dele. Sem 394.04 os valores não vêm. Exige 394.01.` */
	ranqueamento.index(req, res);
});

module.exports = router;
