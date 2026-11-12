const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/vendas/regra_comissao');

/* Venda e Faturamento > Cadastros > Regras de comissão (permissão 360). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de comissão']
	   #swagger.description = `Regras de aplicação de comissão (principal.regras_comis) na ordem de prioridade do desktop, com o resumo de cada
	   dimensão. Filtros: texto (descrição; número também no código), avancado, colunas, ordem, offset, limit, somente_total=1. Exige 360.01.` */
	regra.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de comissão']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos, as dimensões de aplicação (listas e aplicações possíveis) e as opções dos campos.' */
	regra.filtros(req, res);
});
router.get('/busca/:dimensao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de comissão']
	   #swagger.description = 'Busca de itens para as listas de aplicação (dimensão e lista como em /filtros): texto, offset, limit. Devolve { total, data: [{ codigo, aux, nome, detalhe }] }.' */
	regra.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de comissão']
	   #swagger.description = 'Regra completa: comissão, cálculo, faixas, aplicação (cada dimensão com os itens e nomes) e condições. Exige 360.01.' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de comissão']
	   #swagger.description = 'Nova regra (mesmo formato do GET /:id). Recusa (409) a regra com condições equivalentes às de outra. Exige 360.02.' */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de comissão']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST). Exige 360.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de comissão']
	   #swagger.description = 'Exclui as regras (códigos separados por vírgula, tudo ou nada), com os itens e as faixas. Exige 360.04.' */
	regra.delete(req, res);
});

module.exports = router;
