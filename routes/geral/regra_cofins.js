const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/geral/regra_cofins');

/* Venda e Faturamento > Tributações > Regras de Cofins, PIS/Pasep e CSLL (permissão 355). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de Cofins, PIS/Pasep e CSLL']
	   #swagger.description = `Regras de tributação do Cofins, PIS/Pasep e CSLL (publico.regras_cofins) na ordem do cálculo, com o resumo de
	   transação, PIS, Cofins, produtos, serviços, CFOP, transações e UFs. Filtros: texto (descrição; número também no código; dois dígitos
	   também nos CSTs), avancado, colunas, ordem, offset, limit, somente_total=1. Exige 355.01.` */
	regra.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de Cofins, PIS/Pasep e CSLL']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (transações, regimes, CSTs, aplicações, listas, tipos de produto e o que o banco não tem).' */
	regra.filtros(req, res);
});
router.get('/busca/:lista', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de Cofins, PIS/Pasep e CSLL']
	   #swagger.description = 'Busca de itens para as listas (P produtos, C classificações fiscais, G grupos de produtos, Z padronizados, S serviços, GS grupos de serviços, CF regras de CFOP, T transações com ?filial=, só das empresas liberadas, F fornecedores): texto, offset, limit. Devolve { total, data: [{ codigo, filial, nome, detalhe }] }.' */
	regra.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de Cofins, PIS/Pasep e CSLL']
	   #swagger.description = 'Regra completa: transação, emitente, destinatário (UFs), produtos, serviços, CFOP, transações (transacoes.ocultas = quantas são de empresas não liberadas ao usuário), PIS, Cofins e CSLL. Exige 355.01.' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de Cofins, PIS/Pasep e CSLL']
	   #swagger.description = `Nova regra (mesmo formato do GET /:id, mais vigencia_inicio AAAA-MM-DD, vazio = hoje, e simulacao = comprovante de POST /regra_imposto/PIS_COFINS/simular,
	   obrigatório para o contador). 201 gravada; 202 programada para a data ou aguardando aprovação. Recusa (409) a regra equivalente a outra. 422 com transação de empresa não liberada ao usuário. Exige 355.02.` */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de Cofins, PIS/Pasep e CSLL']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST). 200 gravada; 202 programada ou aguardando aprovação; 409 se já há alteração pendente. As transações ocultas continuam na regra. Exige 355.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de Cofins, PIS/Pasep e CSLL']
	   #swagger.description = 'Exclui as regras (códigos separados por vírgula, tudo ou nada), com os itens e as UFs. Recusa (409) regra gravada em vendas, espelhos, pré-notas ou orçamentos. 422 com transações de empresas não liberadas ao usuário. Exige 355.04.' */
	regra.delete(req, res);
});

module.exports = router;
