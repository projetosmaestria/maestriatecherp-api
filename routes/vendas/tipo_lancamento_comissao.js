const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const tipo = require('../../controllers/vendas/tipo_lancamento_comissao');

/* Vendas > Marketplace > Tipos de Lançamento de Comissão Marketplace (permissão 697). As rotas fixas vêm antes de /:id. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de Lançamento de Comissão Marketplace']
	   #swagger.description = 'Valores aceitos pelo banco (API de integração, forma, tipos, D/C), padrões do tipo novo e permissões do usuário.' */
	tipo.opcoes(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de Lançamento de Comissão Marketplace']
	   #swagger.description = 'Campos do filtro avançado (tipo, opções e operadores) e os filtros prontos da tela.' */
	tipo.filtros(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de Lançamento de Comissão Marketplace']
	   #swagger.description = 'Tipos de lançamento (texto, ativo S/N, forma_lancamento, layout, avancado (filtro avançado, JSON), somente_total=1 (só a contagem), ordem, offset, limit -1 = todos).' */
	tipo.index(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de Lançamento de Comissão Marketplace']
	   #swagger.description = 'Tipo de lançamento com os nomes dos cadastros e quantas comissões o usam.' */
	tipo.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de Lançamento de Comissão Marketplace']
	   #swagger.description = 'Novo tipo { descricao, ativo, tipo_valor, forma_lancamento, layout, tipo_conciliacao, tipo_comissao, fornecedor, plano_financeiro, centro_custo, tipo_pagamento, conta } (697.02).' */
	tipo.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de Lançamento de Comissão Marketplace']
	   #swagger.description = 'Altera o tipo (mesmo corpo; 697.03).' */
	tipo.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Tipos de Lançamento de Comissão Marketplace']
	   #swagger.description = 'Exclui o tipo que nenhuma comissão de pedido usa (697.04).' */
	tipo.delete(req, res);
});

module.exports = router;
