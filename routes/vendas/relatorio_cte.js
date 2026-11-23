const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const relatorio = require('../../controllers/vendas/relatorio_cte');

/*
 * Venda e Faturamento > CT-e > Relatório CTE (só leitura, sem permissão própria, como no desktop). Filtros: empresa
 * (0 = todas), de, ate (emissão), papel (tomador|remetente|destinatario) e cliente, origem_tomador e origem_cte
 * (todos|interno|externo), situacoes (N,T,R,P,A,D,C) e texto. As rotas fixas vêm antes de /:id.
 */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório CTE']
	   #swagger.description = 'Empresas ativas, situações, papéis do cliente, origens e os recursos que o banco não tem.' */
	relatorio.opcoes(req, res);
});
router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório CTE']
	   #swagger.description = 'Todos os CT-e dos filtros (até 20.000) na ordem do desktop, com os totais por empresa e a descrição dos filtros.' */
	relatorio.relatorio(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório CTE']
	   #swagger.description = 'CT-e com os totais (filtros, ordem, offset, limit; -1 = até 20.000).' */
	relatorio.index(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório CTE']
	   #swagger.description = 'CT-e com as notas (documentos anexos), protocolo e último retorno da SEFAZ.' */
	relatorio.read(req, res);
});

module.exports = router;
