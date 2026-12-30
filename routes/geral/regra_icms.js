const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const regra = require('../../controllers/geral/regra_icms');

/* Venda e Faturamento > Tributações > Regras de ICMS (permissão 034). As rotas fixas vêm antes de /:id. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = `Regras de tributação do ICMS (publico.regras_icms) na ordem do cálculo, com o resumo de operação, CST/CSOSN, ICMS,
	   ST, DIFAL, produtos, transações, atividades e destino. Filtros: texto (descrição e justificativas; número também no código; 2 ou 3
	   dígitos no CST/CSOSN; 2 letras nas UFs), avancado, colunas, ordem, offset, limit, somente_total=1. Só as regras de
	   todas as empresas e as das empresas liberadas ao usuário. Exige 034.01.` */
	regra.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Catálogo do filtro avançado, filtros prontos e as opções da tela (CST e CSOSN com o que cada um usa, regimes, MVA, bases do ST aceitas pelo banco, origens, marcas das justificativas, empresas).' */
	regra.filtros(req, res);
});
router.get('/busca/:lista', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Busca de itens para as listas (P produtos, C classificações fiscais, G grupos, N CEST, L cidades, T transações com ?filial=, só das empresas liberadas, A CNAEs): texto, offset, limit. Devolve { total, data: [{ codigo, filial, nome, detalhe }] }.' */
	regra.busca(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Regra completa (404 se é de empresa não liberada ao usuário; transacoes.ocultas = quantas transações são de empresas não liberadas): operação, emitente, destinatário (UFs), origens, cidades, transações, produtos, CNAEs, ICMS, ICMS/ST, presumido, crédito presumido (credito_presumido: { codigo, percentual }), DIFAL e dados adicionais. Exige 034.01.' */
	regra.read(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Nova regra (mesmo formato do GET /:id). Também recebe vigencia_inicio (AAAA-MM-DD, vazio = hoje) e simulacao (comprovante de POST /regra_imposto/ICMS/simular, obrigatório para o contador). credito_presumido: { codigo (8 ou 10 letras e números), percentual (até 100) }, os dois ou nenhum; ainda não preenche a nota. 201 gravada; 202 programada para a data ou aguardando aprovação. Recusa (409) a regra equivalente a outra. 422 com empresa ou transação de empresa não liberada ao usuário. Exige 034.02.' */
	regra.create(req, res);
});
router.put('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Altera a regra (mesmo corpo do POST; sem credito_presumido, o gravado é mantido). 200 gravada; 202 programada ou aguardando aprovação; 409 se já há alteração pendente. 404 se a regra é de empresa não liberada ao usuário; as transações ocultas continuam na regra. Exige 034.03.' */
	regra.update(req, res);
});
router.delete('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Tributações - Regras de ICMS']
	   #swagger.description = 'Exclui as regras (códigos separados por vírgula, tudo ou nada), com os itens, as UFs e os CNAEs. Recusa (409) também a regra com alteração pendente. Recusa (409) regra gravada em vendas, espelhos, compras, orçamentos ou no PDV. 404 com regra de empresa não liberada ao usuário e 422 com transações de empresas não liberadas. Exige 034.04.' */
	regra.delete(req, res);
});

module.exports = router;
