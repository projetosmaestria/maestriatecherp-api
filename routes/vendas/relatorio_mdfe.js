const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const relatorio = require('../../controllers/vendas/relatorio_mdfe');

/* Venda e Faturamento > Relatórios gerenciais > Relatórios MDF-e (permissão 033.01). As rotas fixas vêm antes de /:id. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatórios MDF-e']
	   #swagger.description = 'Empresas liberadas ao usuário, situações (e as marcadas ao abrir), agrupamentos, periodicidades e o período máximo.' */
	relatorio.opcoes(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatórios MDF-e']
	   #swagger.description = 'MDF-e pela data de emissão. Filtros: de, ate (obrigatórios), empresa, situacoes (A,N,D,R,C,E,P,T), agrupar (nenhum|motorista|veiculo|periodo), periodicidade (diario|semanal|mensal), texto (número, chave, placa ou condutor), ordem, offset, limit (-1 = todos). Devolve { total, totais: { quantidade, carga, peso }, data }.' */
	relatorio.index(req, res);
});
router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatórios MDF-e']
	   #swagger.description = 'Todos os MDF-e dos filtros na ordem do agrupamento, com os condutores, os documentos (NF-e/CT-e), os totais por grupo e geral e a descrição dos filtros.' */
	relatorio.relatorio(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatórios MDF-e']
	   #swagger.description = 'MDF-e com os condutores e os documentos (prévia).' */
	relatorio.read(req, res);
});

module.exports = router;
