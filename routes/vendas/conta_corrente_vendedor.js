const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const cc = require('../../controllers/vendas/conta_corrente_vendedor');

/* Venda e Faturamento > Vendas > Conta Corrente do Vendedor (permissão 464). */

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conta Corrente do Vendedor']
	   #swagger.description = 'Empresas, tipos de documento, movimentos, aceites e o que o usuário pode fazer (permissões 464). Exige 464.01.' */
	cc.filtros(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conta Corrente do Vendedor']
	   #swagger.description = `Lançamentos com o saldo anterior, o saldo corrido e os totais. Filtros do desktop: texto, empresa, vendedor
	   (sem a 464.10 só o próprio), data (faturamento|lancamento), de/ate (padrão o mês atual), numero_faturamento, cliente, fornecedor,
	   entrada_de/entrada_ate, saida_de/saida_ate, tipos (FATURAMENTO,FRETE,DESCONTO,CONHECIMENTO_FRETE,BRINDE,LANCAMENTO_DIRETO),
	   movimentos (CREDITO,DEBITO), aceite (S|N|todos; padrão S); ordem só pela data; offset, limit (-1 = todos). Exige 464.01.` */
	cc.index(req, res);
});
router.get('/vendedores', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conta Corrente do Vendedor']
	   #swagger.description = 'Vendedores que o usuário pode escolher (texto, ativo, offset, limit): sem a 464.15 só os do departamento dele; sem a 464.10 só ele.' */
	cc.vendedores(req, res);
});
router.post('/acoes/:acao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conta Corrente do Vendedor']
	   #swagger.description = 'aceitar | estornar_aceite (464.08), verificar | estornar_verificacao (464.09) nos lançamentos diretos { ids }. O aceite soma no saldo do vendedor e o estorno desfaz.' */
	cc.acao(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conta Corrente do Vendedor']
	   #swagger.description = 'Lançamento com os produtos, o frete, o faturamento e as notas referenciadas. Exige 464.01.' */
	cc.ver(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conta Corrente do Vendedor']
	   #swagger.description = 'Inclui lançamento direto { empresa, vendedor, movimento (CREDITO|DEBITO), valor, data, descricao, observacao }, sem aceite. Exige 464.02.' */
	cc.incluir(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conta Corrente do Vendedor']
	   #swagger.description = 'Altera lançamento direto ainda não aceito. Exige 464.06.' */
	cc.alterar(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Conta Corrente do Vendedor']
	   #swagger.description = 'Exclui lançamento direto ainda não aceito. Exige 464.07.' */
	cc.excluir(req, res);
});

module.exports = router;
