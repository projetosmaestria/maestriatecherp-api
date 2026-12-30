const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const conhecimentos = require('../../controllers/vendas/cte_qive');

/* Venda e Faturamento > Vendas > Conhecimentos de Transporte Qive (permissão 433.115). */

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
router.post('/lancar/conferir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conhecimentos de Transporte Qive']
	   #swagger.description = `Confere os CT-e antes de lançar, sem gravar: transações de frete da empresa e, de cada CT-e, o que será lançado, os erros e os avisos.
	   Corpo: ids (chaves de acesso, até 50), consulta (empresa, tipo, de, ate, somente_cnpj) e dados. Exige 433.115 e 032.01.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { ids: ['41261244556677000188570010000005001123456780'], consulta: { empresa: 1, tipo: 'tomador', de: '2026-12-01', ate: '2026-12-25', somente_cnpj: 'S' }, dados: { transacao: 10 } } } */
	conhecimentos.conferirLancamento(req, res);
});
router.post('/lancar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conhecimentos de Transporte Qive']
	   #swagger.description = `Lança cada CT-e como nota de frete (nota, conta a pagar e ligação com as NF-e transportadas). O que tem problema fica de fora e não impede os outros.
	   confirmados: chaves dos CT-e pagos por outro tomador que o usuário confirmou. Dados inválidos: 422 e nada é gravado. Exige 433.115 e 032.01.` */
	/* #swagger.parameters['body'] = { in: 'body', schema: { ids: ['41261244556677000188570010000005001123456780'], consulta: { empresa: 1, tipo: 'tomador', de: '2026-12-01', ate: '2026-12-25', somente_cnpj: 'S' }, dados: { transacao: 10, serie: 5, plano: 13, centro_custo: 0, tipo_pagamento: 2, entrada: '2026-12-25', vencimento: '2027-01-10', cfop: '1.353' }, confirmados: [] } } */
	conhecimentos.lancar(req, res);
});

module.exports = router;
