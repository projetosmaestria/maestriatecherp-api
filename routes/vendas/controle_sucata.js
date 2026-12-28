const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const cs = require('../../controllers/vendas/controle_sucata');

/* Venda e Faturamento > Vendas > Controle de Sucata (permissão 718). */

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Controle de Sucata']
	   #swagger.description = 'Empresas (prazo de vencimento e gerar financeiro), última cotação, opções e permissões. Exige 718.01.' */
	cs.filtros(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Controle de Sucata']
	   #swagger.description = `Lançamentos com o saldo anterior e o saldo corrido em quantidade. Filtros do desktop: texto, empresa, cliente,
	   vendedor (sem a 464.10 só o próprio), data (vencimento|lancamento|faturamento; padrão vencimento), de/ate (padrão o mês atual),
	   numero_faturamento, faixas valor_/qtd_ entrada/saida _de/_ate, tipos (FATURAMENTO,LANCAMENTO_DIRETO), movimentos (CREDITO,DEBITO),
	   aceite (todos|S|N); avancado (filtro avançado, JSON); somente_total=1 (só a contagem); ordem só pela data; offset, limit (-1 = todos);
	   agrupar=cliente (relatório por cliente: linhas pelo nome do cliente e pela data, saldo anterior e saldo corrido de cada cliente e `grupos` com o resumo de cada um). Só as empresas liberadas ao usuário. Exige 718.01.` */
	cs.index(req, res);
});
router.get('/vendedores', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Controle de Sucata']
	   #swagger.description = 'Vendedores para a busca (texto, ativo, offset, limit; para=lancamento lista todos para quem pode incluir/alterar).' */
	cs.vendedores(req, res);
});
router.get('/cliente/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Controle de Sucata']
	   #swagger.description = 'Cliente e o vendedor dele (o formulário do lançamento traz o vendedor do cliente).' */
	cs.cliente(req, res);
});
router.post('/acoes/:acao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Controle de Sucata']
	   #swagger.description = 'aceitar | estornar_aceite nos lançamentos diretos { ids }. Exige 718.08.' */
	cs.acao(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Controle de Sucata']
	   #swagger.description = 'Lançamento com os itens, o faturamento, as notas referenciadas e os títulos a pagar/receber. Exige 718.01.' */
	cs.ver(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Controle de Sucata']
	   #swagger.description = 'Inclui lançamento direto { empresa, cliente, vendedor, movimento, quantidade, valor, valor_cotacao, utilizar_cotacao, data, vencimento, descricao, observacao }, sem aceite. Exige 718.02.' */
	cs.incluir(req, res);
});
router.put('/:id/vencimento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Controle de Sucata']
	   #swagger.description = 'Altera o vencimento { vencimento } de lançamento sem título baixado. Exige 718.06.' */
	cs.vencimento(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Controle de Sucata']
	   #swagger.description = 'Altera lançamento direto sem conta a pagar/receber (volta para sem aceite). Exige 718.03.' */
	cs.alterar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Controle de Sucata']
	   #swagger.description = 'Exclui lançamento direto não aceito e sem conta a pagar/receber. Exige 718.04.' */
	cs.excluir(req, res);
});

module.exports = router;
