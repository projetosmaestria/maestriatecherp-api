const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const notas = require('../../controllers/vendas/notas_qive');

/* Venda e Faturamento > Vendas > Notas Fiscais Qive (permissão 433.109). */

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas Fiscais Qive']
	   #swagger.description = 'Empresas com a integração Qive ativa (com o CNPJ), tipos de nota, situações no SAX e limites. Exige 433.109.' */
	notas.filtros(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas Fiscais Qive']
	   #swagger.description = `NF-e da Qive, como o desktop: empresa, de/ate (entrada na Qive, AAAA-MM-DD; padrão os últimos 10 dias),
	   tipo (recebidas|emitidas|transportador|autorizadas), somente_cnpj (S/N, padrão S). A consulta fica guardada por 10 minutos:
	   texto, situacao_sax (todas|fora_sax|no_sax), ordem, offset e limit (-1 = todas) trabalham sobre ela; atualizar=1 consulta a Qive de
	   novo; conferir_sax=1 relê só as notas já lançadas no SAX. Cada nota vem com a nota lançada no SAX (mesma chave) e o fornecedor do emitente. Até 2.000 notas. Exige 433.109.` */
	notas.index(req, res);
});
router.get('/nota', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas Fiscais Qive']
	   #swagger.description = 'Prévia da nota (empresa, tipo, chave): DANFE, nota no SAX e a conferência para o faturamento (fornecedor e produtos). Exige 433.109.' */
	notas.nota(req, res);
});
router.get('/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas Fiscais Qive']
	   #swagger.description = 'XML da nota (empresa, tipo, chave). Exige 433.109.' */
	notas.xml(req, res);
});
router.get('/danfe', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas Fiscais Qive']
	   #swagger.description = 'DANFE da nota em PDF (empresa, tipo, chave). Exige 433.109.' */
	notas.danfe(req, res);
});
router.get('/entrada', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Notas Fiscais Qive']
	   #swagger.description = 'NF-e (empresa, tipo, chave) para a tela da nota de entrada: número, emitente, valor e XML. 409 se já foi lançada na empresa. Exige 433.109 e 032.01.' */
	notas.entrada(req, res);
});

module.exports = router;
