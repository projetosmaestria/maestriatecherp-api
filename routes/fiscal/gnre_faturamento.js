const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const gnre = require('../../controllers/fiscal/gnre');

/*
 * Guia GNRE do faturamento, montada em /faturamentos ao lado de routes/financeiro/faturamentos.js. Fica em arquivo próprio
 * porque o swagger-autogen troca descrições por "null0" conforme a quantidade de rotas daquele arquivo.
 */

router.get('/:id/gnre', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.description = 'Guias GNRE do faturamento e a proposta de geração: imposto e valor pelo cálculo da transação, padrões da UF de destino e as opções de receita, documento, produto e detalhamento. Sem guia a gerar, o motivo vem em <code>motivo</code>. Cada guia traz a situação no portal, a linha digitável e o PIX quando autorizada e o motivo de cada ação que não cabe. Exige 033.34, 033.37, 033.38, 033.39 ou 033.40.' */
	gnre.abrir(req, res);
});
router.post('/:id/gnre', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Gera a guia GNRE e a conta a pagar na mesma transação. O valor é o da nota (não vem no corpo). Não transmite ao portal. Exige 033.34; acima do teto de gastos, 115.22. 422 campos ou nota sem valor; 409 já existe guia do mesmo imposto.'
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { fornecedor: 10, plano: 13, centro_custo: 1, tipo_pagamento: 5, vencimento: '2026-12-30', lancamento: '2026-12-24', documento_pagar: '1-000000123', receita: 1, documento: 1, produto: 1, detalhamento: 1, transmitir_ie: 'N', periodo: '0', mes_referencia: 12, ano_referencia: 2026, data_despacho: '' } } */
	gnre.gerar(req, res);
});
router.put('/:id/gnre/:guia', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Altera os dados da guia GNRE ainda não autorizada (imposto, receita, documento, produto, detalhamento, inscrição estadual, período, referência e data do despacho). Não muda a conta a pagar. Exige 033.40. 409 guia autorizada ou em processamento.'
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { tipo_imposto: 'ICMS', receita: 1, documento: 1, produto: 1, detalhamento: 1, transmitir_ie: 'N', periodo: '0', mes_referencia: 12, ano_referencia: 2026, data_despacho: '' } } */
	gnre.alterar(req, res);
});
router.post('/:id/gnre/:guia/transmitir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Transmite a guia GNRE ao Portal GNRE com o certificado A1 da empresa e grava o recibo. O resultado vem na consulta, a partir de 30 segundos. <code>aceita</code> falso = o portal recusou na chegada. Exige 033.37. 409 guia autorizada, em processamento ou UF sem o serviço; 409 com <code>confirmar_reenvio</code> quando o envio anterior ficou sem resposta; 422 pendências; 502 portal sem resposta.'
	   #swagger.parameters['body'] = { in: 'body', schema: { confirmar_reenvio: false } } */
	gnre.transmitir(req, res);
});
router.post('/:id/gnre/:guia/consultar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'Consulta no Portal GNRE o resultado da guia transmitida e grava a situação (autorizada, em processamento ou rejeitada, com o motivo). Exige 033.39. 409 guia sem recibo ou já autorizada.' */
	gnre.consultar(req, res);
});
router.get('/:id/gnre/:guia/pdf', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro']
	   #swagger.description = 'PDF da guia GNRE autorizada, como o Portal GNRE devolve. Exige 033.38. 409 guia não autorizada; 502 o portal não devolveu o PDF.' */
	gnre.imprimir(req, res);
});

module.exports = router;
