const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const datafrete = require('../../controllers/parametro/integracao_datafrete');

/* Cotação de fretes Datafrete (orçamento/pedido). A configuração fica em /empresa/:id/integracao_datafrete. */

router.get('/ativa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Se alguma empresa tem a cotação de fretes Datafrete ligada: { ativa, empresas, valor_no_frete } (valor_no_frete = parâmetro do sistema VALOR_FRETE_CONSULTA_API: o valor cotado vai também para o frete do pedido). O orçamento/pedido e o cadastro de fornecedores mostram os recursos da Datafrete só quando ativa (como o desktop).' */
	datafrete.ativa(req, res);
});
router.get('/caracteristicas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = 'Características cadastradas (código e descrição), para escolher as de largura, altura e comprimento na configuração da Datafrete.' */
	datafrete.caracteristicas(req, res);
});
router.post('/cotar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integrações']
	   #swagger.description = `Cota o frete na Datafrete (não grava nada). Corpo: empresa (do pedido), empresa_escolhida (quando a API pediu), cliente, itens [{ produto_id, quantidade, valor }] ou volumes [{ peso (kg), largura, altura, comprimento (na unidade da integração) }] com valor_volumes.<br>
	   Responde { id_cotacao, empresa, aviso, ordem, opcoes: [{ indice, cod_tabela, transportador, cnpj, tipo, tipo_texto, descricao, prazo, previsao, valor, transportadora: { codigo, nome } | null, json }], resposta_json }.<br>
	   409 (codigo desligada, incompleta ou escolher_empresa com a lista empresas), 422 com campos (cliente sem CEP, produto sem peso ou medidas), 404 sem opções, 502/503 erro da Datafrete.` */
	datafrete.cotar(req, res);
});

module.exports = router;
