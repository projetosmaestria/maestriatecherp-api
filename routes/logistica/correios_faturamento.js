const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const correios = require('../../controllers/logistica/correios');

/* Etiqueta dos Correios de um faturamento, montada em /faturamentos (arquivo próprio pelo mesmo motivo de routes/fiscal/gnre_faturamento.js). */

router.get('/:id/correios', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Etiqueta dos Correios do faturamento: a atual e as anteriores, a embalagem e o peso da nota, as embalagens cadastradas na empresa e, em <code>pendencias</code>, tudo o que falta para gerar. <code>cobranca_pendente</code> = o título do frete do contrato do cliente ainda não foi gerado. Exige 433.20.' */
	correios.abrir(req, res);
});
router.post('/:id/correios', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Gera a pré-postagem nos Correios e grava o código de rastreio. Nota que já tem etiqueta devolve a existente (200), sem criar outra; <code>nova</code> verdadeiro cria outra e mantém a anterior no histórico. A embalagem (centímetros) é gravada na nota; o peso (kg) vale só para a etiqueta. Com contrato do cliente, cota o frete e gera um título a receber por nota. Exige 433.20. 422 com <code>erros</code> = dados que faltam; 409 geração em andamento; 502 recusa ou falta de resposta dos Correios (<code>incerto</code> = a etiqueta pode ter sido criada).'
	   #swagger.parameters['body'] = { in: 'body', schema: { nova: false, peso: 1.5, embalagem: { tipo: '002', altura: 10, largura: 20, comprimento: 30, diametro: 0 } } } */
	correios.gerar(req, res);
});
router.post('/:id/correios/cobranca', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Tenta de novo a cotação do frete e o título a receber do contrato do cliente, quando falharam ao gerar a etiqueta. Exige 433.20. 409 título já gerado ou cliente sem contrato com cobrança.' */
	correios.cobrar(req, res);
});
router.get('/:id/correios/pdf', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'PDF da etiqueta dos Correios. Se os Correios ainda não terminaram o arquivo, responde 409 com <code>processando</code>: basta pedir de novo, a etiqueta é a mesma. Exige 433.20.' */
	correios.pdf(req, res);
});
router.get('/:id/correios/declaracao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Declaração de conteúdo da etiqueta, em <code>html</code>, como os Correios devolvem. Exige 433.20. 409 nota sem etiqueta.' */
	correios.declaracao(req, res);
});

module.exports = router;
