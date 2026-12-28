const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/vendas/regra_comissao_marketplace');

/* Vendas > Marketplace > Regras Comissão Marketplace (permissão 695). As rotas fixas vêm antes de /:id. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras Comissão Marketplace']
	   #swagger.description = 'Tipos de regra, frete por conta, aplicações, dimensões (listas e se o item leva grupo ou valor), padrões da regra nova e permissões do usuário.' */
	regra.opcoes(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras Comissão Marketplace']
	   #swagger.description = 'Campos do filtro avançado (tipo, opções e operadores) e os filtros prontos da tela.' */
	regra.filtros(req, res);
});
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras Comissão Marketplace']
	   #swagger.description = `Regras com o resumo de cada aplicação. Filtros: texto (descrição; número também no código), tipo_regra (PRODUTO|FRETE),
	   situacao (vigente|futura|vencida|inativa|ativa), aplic_produto (N|G|C|E), avancado (filtro avançado, JSON), somente_total=1 (só a contagem), ordem, offset, limit (-1 = todas). Ordem padrão do desktop: a mais nova primeiro.` */
	regra.index(req, res);
});
router.get('/busca/:dimensao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras Comissão Marketplace']
	   #swagger.description = 'Itens para as listas de aplicação (empresas só as liberadas ao usuário, regioes, vendedores, formas_pagamento, produtos com ?lista=C|G|M|P|S): texto, offset, limit. Devolve { total, data: [{ codigo, grupo, nome, detalhe }] }.' */
	regra.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras Comissão Marketplace']
	   #swagger.description = 'Regra completa (404 se só vale para empresas não liberadas ao usuário; aplicacao.empresas.ocultas = quantas empresas da lista não são liberadas): dados, validade, frete, aplicação (cada lista com os itens e nomes, produtos condicional) e o uso (itens de comissão e pedidos calculados com ela).' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras Comissão Marketplace']
	   #swagger.description = 'Nova regra (mesmo formato do GET /:id): descricao, tipo_regra, ativo, perc_comissao, data_inicio, data_fim, opções, frete_por_conta, perc_rateio_frete, coparticipacao_desconto, aplicacao. 422 com empresa não liberada ao usuário. Exige 695.02.' */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras Comissão Marketplace']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST). 404 se o usuário não vê a regra; as empresas ocultas continuam nela. Exige 695.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras Comissão Marketplace']
	   #swagger.description = 'Exclui a regra e as listas. Recusa (409) a regra já usada no cálculo de comissões de pedidos. 404 se o usuário não vê a regra e 422 se ela também vale para empresas não liberadas. Exige 695.04.' */
	regra.delete(req, res);
});

module.exports = router;
