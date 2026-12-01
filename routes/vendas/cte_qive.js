const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const conhecimentos = require('../../controllers/vendas/cte_qive');

/* Venda e Faturamento > Vendas > Conhecimentos de Transporte Qive (permissão 433.115). Só consulta: nada é gravado. */

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conhecimentos de Transporte Qive']
	   #swagger.description = 'Empresas com a integração Qive ativa (com o CNPJ), tipos (tomador/não tomador), situações no SAX e limites. Exige 433.115.' */
	conhecimentos.filtros(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conhecimentos de Transporte Qive']
	   #swagger.description = `CT-e da Qive, como o desktop: empresa, de/ate (entrada na Qive, AAAA-MM-DD; padrão os últimos 10 dias),
	   tipo (tomador|nao_tomador), somente_cnpj (S/N, padrão S). A consulta fica guardada por 10 minutos: texto, situacao_sax
	   (todas|fora_sax|no_sax), ordem, offset e limit (-1 = todos) trabalham sobre ela; atualizar=1 consulta a Qive de novo. Cada CT-e vem
	   com o faturamento lançado no SAX (cad_nf.CHAVE_NFE com a chave do CT-e). Até 2.000 conhecimentos. Exige 433.115.` */
	conhecimentos.index(req, res);
});
router.get('/conhecimento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conhecimentos de Transporte Qive']
	   #swagger.description = 'Prévia do CT-e (os filtros da consulta e a chave): partes, valores, faturamento no SAX e a conferência do faturamento (remetente fornecedor, destinatário cliente, transportadora fornecedor). Exige 433.115.' */
	conhecimentos.conhecimento(req, res);
});
router.get('/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conhecimentos de Transporte Qive']
	   #swagger.description = 'XML do CT-e (os filtros da consulta e a chave). Exige 433.115.' */
	conhecimentos.xml(req, res);
});

module.exports = router;
