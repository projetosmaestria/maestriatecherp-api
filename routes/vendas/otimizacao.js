const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const otimizacao = require('../../controllers/vendas/otimizacao');

/* Venda e Faturamento > Vendas > Otimiza Orçamento / Pedido de Venda / Faturamento (permissões 316, 317 e 384). */

router.get('/notas/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Limpeza (Otimiza)']
	   #swagger.description = 'Empresas liberadas, transações e séries para os filtros da limpeza de notas. Exige 384.01.' */
	otimizacao.opcoesNotas(req, res);
});
router.get('/notas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Limpeza (Otimiza)']
	   #swagger.description = 'Notas do período de entrada/saída (de, ate obrigatórios; empresa, transacao &quot;filial-codigo&quot;, serie, cli_for C|F, codigo_cli_for, vendedor), até 5.000, com o que impede excluir cada uma. Exige 384.01.' */
	otimizacao.listarNotas(req, res);
});
router.post('/notas/excluir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Limpeza (Otimiza)']
	   #swagger.description = 'Exclui as notas { codigos (até 200), financeiro } com o alcance do desktop, cada uma numa transação; devolve as excluídas e as recusadas com o motivo. Exige 384.01.' */
	otimizacao.excluirNotas(req, res);
});
router.post('/orcamento/reprovar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Limpeza (Otimiza)']
	   #swagger.description = 'Reprova os orçamentos em aberto { codigos }. Exige 316.01.' */
	otimizacao.reprovar(req, res);
});
router.get('/:tipo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Limpeza (Otimiza)']
	   #swagger.description = 'Orçamentos (tipo orcamento, 316.01) ou pedidos (tipo pedido, 317.01): de, ate, cliente, vendedor, situacoes, destacados, pronta_entrega, garantia; até 5.000, com o que impede excluir cada um.' */
	otimizacao.listarPedidos(req, res);
});
router.post('/:tipo/excluir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Limpeza (Otimiza)']
	   #swagger.description = 'Exclui os orçamentos/pedidos { codigos (até 200) } com as tabelas do desktop, cada um numa transação; devolve os excluídos e os recusados com o motivo.' */
	otimizacao.excluirPedidos(req, res);
});

module.exports = router;
