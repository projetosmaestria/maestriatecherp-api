const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const notas = require('../../controllers/vendas/nfse_qive');

/* Venda e Faturamento > Vendas > Notas Fiscais de Serviço Qive (permissão 433.116). Só consulta: nada é gravado. */

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas Fiscais de Serviço Qive']
	   #swagger.description = 'Empresas com a integração Qive ativa (com o CNPJ), tipos de nota e limites. Exige 433.116.' */
	notas.filtros(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas Fiscais de Serviço Qive']
	   #swagger.description = `NFS-e da Qive, como o desktop: empresa, de/ate (entrada na Qive, AAAA-MM-DD; padrão os últimos 10 dias),
	   tipo (tomador|emissor|intermediador), somente_cnpj (S/N, padrão S). A consulta fica guardada por 10 minutos: texto, ordem,
	   offset e limit (-1 = todas) trabalham sobre ela; atualizar=1 consulta a Qive de novo. Até 2.000 notas. Exige 433.116.` */
	notas.index(req, res);
});
router.get('/nota', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas Fiscais de Serviço Qive']
	   #swagger.description = 'Prévia da nota (os filtros da consulta e o id da Qive). Exige 433.116.' */
	notas.nota(req, res);
});
router.get('/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas Fiscais de Serviço Qive']
	   #swagger.description = 'XML da nota (os filtros da consulta e o id); formato=abrasf baixa o XML no padrão ABRASF. Exige 433.116.' */
	notas.xml(req, res);
});

module.exports = router;
