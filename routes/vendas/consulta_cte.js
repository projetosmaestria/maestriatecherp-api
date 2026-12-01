const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const cte = require('../../controllers/vendas/consulta_cte');

/* Venda e Faturamento > Vendas > Consulta CTE (permissões 033 - Faturamento - Consultas). */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Empresas liberadas, séries e transações usadas nos CT-e, situações, o período inicial e o que o usuário pode (excluir: 033.04+033.09; totalizar: 033.22). Exige 033.01.' */
	cte.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = `CT-e emitidos (principal.cad_cte) das empresas liberadas: texto (número, remetente, emitente, destinatário, tomador,
	   transação, chave ou município de envio/fim), empresa, de/ate (data de saída; padrão os últimos 30 dias), transacao (filial-código), serie,
	   cancelamento (todas|canceladas|nao_canceladas), situacoes (A,N,D,R,C; pendentes e transmitidas sempre entram), ordem, offset, limit. Exige 033.01.` */
	cte.index(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Detalhe do CT-e: transmissão, tomador e partes, serviços, documentos, itens da carga, eventos, parcelas, XML guardados e o que impede excluir. Exige 033.01.' */
	cte.detalhe(req, res);
});
router.get('/:id/xml', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'XML guardado do CT-e (xml_cte); tipo=carta baixa o XML da carta de correção. Exige 033.01.' */
	cte.xml(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Consulta CTE']
	   #swagger.description = 'Exclui o CT-e não transmitido ou rejeitado, sem título recebido, com serviços, documentos, itens, XML, eventos, títulos em aberto e parcelas. Exige 033.04 e 033.09.' */
	cte.excluir(req, res);
});

module.exports = router;
