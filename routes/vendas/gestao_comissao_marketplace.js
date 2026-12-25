const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const gestao = require('../../controllers/vendas/gestao_comissao_marketplace');

/* Vendas > Marketplace > Gerenciador de Comissão Marketplace (permissão 696). As rotas fixas vêm antes de /:id. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de Comissão Marketplace']
	   #swagger.description = 'Empresas liberadas, tipos, integrações, origens, períodos, tipos de lançamento manuais e as permissões do usuário.' */
	gestao.opcoes(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de Comissão Marketplace']
	   #swagger.description = 'Campos do filtro avançado (tipo, opções e operadores) e os filtros prontos da tela.' */
	gestao.filtros(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de Comissão Marketplace']
	   #swagger.description = 'Comissões: empresa (código ou sem), pedido (código ou interno), vendedor, tipo, api, origem (regra|manual|conciliacao), períodos <cadastro|pedido|liberacao|pagamento|cancelamento>_de/_ate, avancado (filtro avançado, JSON), somente_total=1 (só a contagem), ordem, offset, limit (-1 = todas). Devolve { total, totais, data }.' */
	gestao.index(req, res);
});
router.get('/pedido/:pedido', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de Comissão Marketplace']
	   #swagger.description = 'Pedido (código ou código interno) para o lançamento manual: empresa, vendedor, integração e as comissões que já tem.' */
	gestao.pedido(req, res);
});
router.get('/recalculo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de Comissão Marketplace']
	   #swagger.description = 'Simula o recálculo, sem gravar: de, ate (cadastro do pedido, obrigatórios), empresa, pedido, vendedor. Devolve o resumo e cada pedido com a comissão atual e a recalculada. Exige 696.02.' */
	gestao.simular(req, res);
});
router.post('/recalculo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de Comissão Marketplace']
	   #swagger.description = 'Aplica o recálculo (mesmos filtros): troca só as comissões calculadas pela regra; manuais e conciliadas ficam. Exige 696.02.' */
	gestao.recalcular(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de Comissão Marketplace']
	   #swagger.description = 'Lançamento de comissão com os itens calculados (produto ou frete, com a regra), a origem e se pode ser alterado.' */
	gestao.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de Comissão Marketplace']
	   #swagger.description = 'Lançamento manual { pedido, tipo_lancamento, vendedor, api, parcela, valor, data }. Exige 696.03.' */
	gestao.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de Comissão Marketplace']
	   #swagger.description = 'Altera o lançamento manual (o pedido não muda). Exige 696.04.' */
	gestao.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de Comissão Marketplace']
	   #swagger.description = 'Exclui o lançamento manual que a conciliação ainda não usou. Exige 696.05.' */
	gestao.delete(req, res);
});

module.exports = router;
