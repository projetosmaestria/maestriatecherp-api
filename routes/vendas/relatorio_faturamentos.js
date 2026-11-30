const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const relatorio = require('../../controllers/vendas/relatorio_faturamentos');

/*
 * Venda e Faturamento > Relatórios gerenciais > Relatório Gerenciador de Faturamento (só leitura, permissão 033.05).
 * Filtros: empresa (0 = todas as liberadas), data (emissao|saida), de, ate (obrigatórios), numero_de, numero_ate, ent_sai (E|S),
 * tipo (L,C,H,D,O,T,V,P), situacao (A,N,C,D,R,normal), transacoes ("filial/código" separados por vírgula), series, plano,
 * centro_custo, vendedor, cli_for (C|F) e clifor, sem_compartilhadas, projeto, atividade, divergencia, filtrar_status e
 * status_produtos (A,C,G,P,D), grupo, subgrupo, marca. Apresentação: ordem, agrupar, nome_clifor, nome_vendedor, contato,
 * detalhes (impostos,produtos,servicos,parcelas,vendedores), codigo_produto, custos.
 */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório Gerenciador de Faturamento']
	   #swagger.description = 'Empresas liberadas, transações (com as séries e se geram vendas BI), séries, marcas e as listas fixas do desktop.' */
	relatorio.opcoes(req, res);
});
router.get('/subgrupos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório Gerenciador de Faturamento']
	   #swagger.description = 'Subgrupos do grupo de produtos (filtro das planilhas de produtos).' */
	relatorio.subgrupos(req, res);
});
router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório Gerenciador de Faturamento']
	   #swagger.description = 'Notas dos filtros na ordem escolhida, separadas pelo grupo, com os detalhes pedidos (produtos, serviços, parcelas, vendedores) e os totais.' */
	relatorio.relatorio(req, res);
});
router.get('/planilha/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório Gerenciador de Faturamento']
	   #swagger.description = 'Linhas de uma planilha do desktop: geral, transacao, plano, transportadora, produtos ou categorias.' */
	relatorio.planilha(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório Gerenciador de Faturamento']
	   #swagger.description = 'Notas dos filtros (offset, limit até 500, ordem_grid) com os totais de todas elas.' */
	relatorio.index(req, res);
});

module.exports = router;
