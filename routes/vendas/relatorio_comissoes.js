const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const relatorio = require('../../controllers/vendas/relatorio_comissoes');

/* Relatórios gerenciais > Comissões (TForm_RelComis do desktop, permissão 365.01). As rotas fixas vêm antes de /. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório de comissões']
	   #swagger.description = 'Empresas liberadas, parâmetros (comissão sobre pedido, por parcela), se há empresa de oficina (placa), as listas fixas e o que o usuário pode ver. Exige 365.01.' */
	relatorio.opcoes(req, res);
});
router.get('/relatorio', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório de comissões']
	   #swagger.description = `Comissões agrupadas por vendedor com os totais (o PDF). Filtros: empresa, vendedor, liberado (S/N), pago (S/N),
	   atacado_varejo (A/V), texto e os períodos cadastro_de/ate, vencimento_de/ate, pagamento_de/ate, titulo_de/ate, liberacao_de/ate (ao menos um).
	   Opções: ordem (nome|codigo), base (efetiva com 072.05|venda), cliente (nome|fantasia), itens (072.06), parcela, pagina_vendedor, pedido.
	   Até 2.000 comissões (600 com os itens). Exige 365.01.` */
	relatorio.relatorio(req, res);
});
router.get('/planilha', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório de comissões']
	   #swagger.description = 'Uma linha por comissão, com os mesmos filtros e opções do relatório (até 50.000). Exige 365.01.' */
	relatorio.planilha(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Relatório de comissões']
	   #swagger.description = 'Lista paginada (offset, limit até 500) com os totais dos filtrados. Mesmos filtros e opções do relatório. Exige 365.01.' */
	relatorio.index(req, res);
});

module.exports = router;
