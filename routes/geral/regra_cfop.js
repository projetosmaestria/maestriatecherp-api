const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/geral/regra_cfop');

/* Venda e Faturamento > Tributações > Regras de CFOP (permissão 036). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de CFOP']
	   #swagger.description = `Regras de aplicação de CFOP (publico.regras_cfop) na ordem da consulta do desktop, com o CFOP de 4 dígitos que
	   cada uma gera, as condições, os produtos, os serviços e as transações que a usam. Filtros: texto (descrição, aplicação e CFOP; número
	   também no código; "5102" ou "5.102" acha a regra que gera esse CFOP), ent_sai (E/S), avancado, colunas, ordem, offset, limit,
	   somente_total=1. Exige 036.01.` */
	regra.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de CFOP']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (entrada/saída, domínios, tipos de empresa, aplicações, listas e tipos de produto).' */
	regra.filtros(req, res);
});
router.get('/busca/:lista', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de CFOP']
	   #swagger.description = 'Busca de itens para as listas (P produtos, C classificações fiscais, G grupos de produtos, S serviços, GS grupos de serviços) e do fornecedor da condicional (F): texto, offset, limit. Devolve { total, data: [{ codigo, nome, detalhe }] }.' */
	regra.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de CFOP']
	   #swagger.description = 'Regra completa: CFOP, entrada/saída, condições, produtos (com a lista ou as condições), serviços e as transações que a usam (só as das empresas liberadas ao usuário; transacoes_ocultas = quantas são das outras). Exige 036.01.' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de CFOP']
	   #swagger.description = 'Nova regra (mesmo formato do GET /:id). Também recebe vigencia_inicio (AAAA-MM-DD, vazio = hoje) e simulacao (comprovante de POST /regra_imposto/CFOP/simular, obrigatório para o contador). 201 gravada; 202 programada para a data ou aguardando aprovação. Recusa (409) outra regra com o mesmo CFOP no mesmo sentido. Exige 036.02.' */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de CFOP']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST). 200 gravada; 202 programada ou aguardando aprovação; 409 se já há alteração pendente. Recusa (409) trocar entrada/saída da regra que está em transações. Exige 036.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de CFOP']
	   #swagger.description = 'Exclui as regras (códigos separados por vírgula, tudo ou nada) com os itens. Recusa (409) regra listada em alguma transação. Exige 036.04.' */
	regra.delete(req, res);
});

module.exports = router;
