const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const exportacao = require('../../controllers/vendas/exportacao_lote');

/* Venda e Faturamento > Faturamento > Exportação em Lote (permissão 368.01). */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exportação em Lote']
	   #swagger.description = 'Empresas liberadas, transações, séries (modelos 21, 22, 55, 57, 58, 59, 62, 65 e 99), documentos, tipos, origens, formatos e limites.' */
	exportacao.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exportação em Lote']
	   #swagger.description = 'Filtros: documento (notas|cte|mdfe), empresa (obrigatória), movimento (saidas|entradas|todos), origem (todas|propria|terceiro), transacao, serie, emissao_de/emissao_ate, saida_de/saida_ate, vendedor, transportadora, expedicao, ordem, autorizadas, canceladas, nao_exportadas (S/N).' */
	exportacao.index(req, res);
});
router.post('/exportar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exportação em Lote']
	   #swagger.description = '{ documento, ids, formato: xml|pdf } → .zip em base64 com os XML guardados (e os eventos de cancelamento) ou os DANFE; marca as notas como exportadas.' */
	exportacao.exportar(req, res);
});
router.post('/email', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exportação em Lote']
	   #swagger.description = '{ documento, ids, formato } → um e-mail por documento ao e-mail fiscal do destinatário, pelo servidor de e-mail da empresa.' */
	exportacao.email(req, res);
});
router.post('/planilha', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Exportação em Lote']
	   #swagger.description = '{ documento, ids } → linhas da planilha dos documentos marcados.' */
	exportacao.planilha(req, res);
});

module.exports = router;
