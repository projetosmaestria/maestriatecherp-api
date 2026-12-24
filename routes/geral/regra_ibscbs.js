const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/geral/regra_ibscbs');

/* Venda e Faturamento > Tributações > Regras de IBS e CBS (permissão 716). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IBS e CBS']
	   #swagger.description = `Regras de IBS e CBS (principal.regra_ibscbs) na ordem do cálculo, com o resumo de operação, tributação,
	   produtos, serviços, transações, atividades e destino. Filtros: texto (descrição; número também no código; 3 dígitos no CST; 6 no código
	   da classificação; 2 letras nas UFs), documento (NFE/CTE), avancado, colunas, ordem, offset, limit, somente_total=1. Só as regras de
	   todas as empresas e as das empresas liberadas ao usuário. Exige 716.01.` */
	regra.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IBS e CBS']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela: CSTs (só os que o banco grava), classificações tributárias, tipos de item aceitos, regimes, origens, empresas.' */
	regra.filtros(req, res);
});
router.get('/busca/:lista', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IBS e CBS']
	   #swagger.description = 'Busca de itens para as listas (P produtos, C classificações fiscais, G grupos, N CEST, L cidades, T transações com ?filial=, só das empresas liberadas, S serviços, I itens da lista de serviços, B NBS, A CNAEs): texto, offset, limit. Devolve { total, data: [{ codigo, filial, nome, detalhe }] }.' */
	regra.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IBS e CBS']
	   #swagger.description = 'Regra completa (404 se é de empresa não liberada ao usuário; transacoes.ocultas = quantas transações são de empresas não liberadas): documento, condições (emitente, destinatário com UFs, origens, cidades, transações, produtos, serviços, CNAEs) ou as UFs do CT-e, e a tributação. Exige 716.01.' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IBS e CBS']
	   #swagger.description = 'Nova regra (mesmo formato do GET /:id). Também recebe vigencia_inicio (AAAA-MM-DD, vazio = hoje) e simulacao (comprovante de POST /regra_imposto/IBS_CBS/simular, obrigatório para o contador). 201 gravada; 202 programada para a data ou aguardando aprovação. Recusa (409) a regra equivalente a outra. 422 com empresa ou transação de empresa não liberada ao usuário. Exige 716.02.' */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IBS e CBS']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST; o documento fiscal não muda). 200 gravada; 202 programada ou aguardando aprovação; 409 se já há alteração pendente. 404 se a regra é de empresa não liberada ao usuário; as transações ocultas continuam na regra. Exige 716.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de IBS e CBS']
	   #swagger.description = 'Exclui as regras (códigos separados por vírgula, tudo ou nada) com as listas. Recusa (409) também a regra com alteração pendente. Recusa (409) regra gravada em vendas, orçamentos, pré-notas ou CT-e. 404 com regra de empresa não liberada ao usuário e 422 com transações de empresas não liberadas. Exige 716.04.' */
	regra.delete(req, res);
});

module.exports = router;
