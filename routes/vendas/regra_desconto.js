const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/vendas/regra_desconto');

/* Venda e Faturamento > Cadastros > Regras de desconto (permissão 487). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de desconto']
	   #swagger.description = `Regras de aplicação de desconto (publico.regras_desconto) na ordem de prioridade do desktop, com o resumo de
	   produtos, empresas e validade. Filtros: texto (descrição; número também no código), avancado, colunas, ordem, offset, limit, somente_total=1. Exige 487.01.` */
	regra.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de desconto']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos, as listas da aplicação específica, os tipos de produto e os rótulos das aplicações.' */
	regra.filtros(req, res);
});
router.get('/busca/:lista', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de desconto']
	   #swagger.description = 'Busca de itens para as listas (P produtos, C classificações fiscais, G grupos, M marcas, S subgrupos, empresas): texto, offset, limit. Devolve { total, data: [{ codigo, aux, nome, detalhe }] }.' */
	regra.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de desconto']
	   #swagger.description = 'Regra completa: desconto, quantidade, validade, produtos (lista com nomes ou condições) e empresas. Exige 487.01.' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de desconto']
	   #swagger.description = 'Nova regra (mesmo formato do GET /:id). Recusa (409) a regra equivalente a outra. Exige 487.02.' */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de desconto']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST). Exige 487.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Regras de desconto']
	   #swagger.description = 'Exclui as regras (códigos separados por vírgula, tudo ou nada), com os itens e as empresas. Exige 487.04.' */
	regra.delete(req, res);
});

module.exports = router;
