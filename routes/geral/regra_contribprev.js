const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/geral/regra_contribprev');

/* Venda e Faturamento > Tributações > Regras de contribuição previdenciária (permissão 378). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de contribuição previdenciária']
	   #swagger.description = `Regras de contribuição previdenciária sobre a receita bruta (publico.regras_contribprev) na ordem da consulta do
	   desktop, com a alíquota, a vigência, as condições e as aplicações. Filtros: texto (descrição, origem, destino; número também no código e
	   na alíquota), vigente (S/N), avancado, colunas, ordem, offset, limit, somente_total=1. Exige 378.01.` */
	regra.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de contribuição previdenciária']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (transações, origem/destino, regimes, pessoas, tipos de empresa, aplicações, listas e tipos de produto).' */
	regra.filtros(req, res);
});
router.get('/busca/:lista', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de contribuição previdenciária']
	   #swagger.description = 'Busca de itens para as listas (P produtos, C classificações fiscais, G grupos, Z padronizados, S serviços, GS grupos de serviços, A CNAEs) e do fornecedor da condicional (F): texto, offset, limit. Devolve { total, data: [{ codigo, nome, detalhe }] }.' */
	regra.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de contribuição previdenciária']
	   #swagger.description = 'Regra completa: alíquota, vigência, operação, emitente, destinatário, produtos, serviços e CNAEs. Exige 378.01.' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de contribuição previdenciária']
	   #swagger.description = 'Nova regra (mesmo formato do GET /:id). Também recebe vigencia_inicio (AAAA-MM-DD, vazio = hoje) e simulacao (comprovante de POST /regra_imposto/CONTRIB_PREV/simular, obrigatório para o contador). 201 gravada; 202 programada para a data ou aguardando aprovação. Recusa (409) a regra equivalente a outra no mesmo período. Exige 378.02.' */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de contribuição previdenciária']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST). 200 gravada; 202 programada ou aguardando aprovação; 409 se já há alteração pendente. Exige 378.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de contribuição previdenciária']
	   #swagger.description = 'Exclui as regras (códigos separados por vírgula, tudo ou nada) com os itens. Exige 378.04.' */
	regra.delete(req, res);
});

module.exports = router;
