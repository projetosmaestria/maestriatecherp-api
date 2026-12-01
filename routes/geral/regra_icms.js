const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/geral/regra_icms');

/* Venda e Faturamento > Tributações > Regras de ICMS (permissão 034). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = `Regras de tributação do ICMS (publico.regras_icms) na ordem do cálculo, com o resumo de operação, CST/CSOSN, ICMS,
	   ST, DIFAL, produtos, transações, atividades e destino. Filtros: texto (descrição e justificativas; número também no código; 2 ou 3
	   dígitos no CST/CSOSN; 2 letras nas UFs), avancado, colunas, ordem, offset, limit, somente_total=1. Exige 034.01.` */
	regra.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (CST e CSOSN com o que cada um usa, regimes, MVA, bases do ST aceitas pelo banco, origens, marcas das justificativas, empresas).' */
	regra.filtros(req, res);
});
router.get('/busca/:lista', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Busca de itens para as listas (P produtos, C classificações fiscais, G grupos, N CEST, L cidades, T transações com ?filial=, A CNAEs): texto, offset, limit. Devolve { total, data: [{ codigo, filial, nome, detalhe }] }.' */
	regra.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Regra completa: operação, emitente, destinatário (UFs), origens, cidades, transações, produtos, CNAEs, ICMS, ICMS/ST, presumido, DIFAL e dados adicionais. Exige 034.01.' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Nova regra (mesmo formato do GET /:id). Recusa (409) a regra equivalente a outra. Exige 034.02.' */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST). Exige 034.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Exclui as regras (códigos separados por vírgula, tudo ou nada), com os itens, as UFs e os CNAEs. Recusa (409) regra gravada em vendas, espelhos, compras, orçamentos ou no PDV. Exige 034.04.' */
	regra.delete(req, res);
});

module.exports = router;
