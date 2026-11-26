const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const precode = require('../../controllers/integracao/precode');

/* Integração Precode (433.01; exportar: 009.01; importar: 009.02 e, para grade, 300.02). */

router.get('/transportadoras', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Empresas com a integração ativa e, da escolhida (empresa), as transportadoras da Precode (GET /erp/transportadora) com o fornecedor ligado. Exige 433.01.' */
	precode.transportadoras(req, res);
});
router.put('/transportadoras', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Grava os vínculos { empresa, vinculos: [{ precode, fornecedor }] } (fornecedor 0 desliga), numa transação. Exige 433.01.' */
	precode.gravarTransportadoras(req, res);
});
router.get('/meios_pagamento/tipos_recebimento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Tipos de recebimento da empresa (financeiro.tip_rece). Exige 433.01.' */
	precode.tiposRecebimento(req, res);
});
router.get('/meios_pagamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Meios de pagamento da Precode (lista fixa) com o tipo de recebimento ligado na empresa. Exige 433.01.' */
	precode.meiosPagamento(req, res);
});
router.put('/meios_pagamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Grava os vínculos { empresa, vinculos: [{ meio, tipo }] } (tipo 0 desliga), numa transação. Exige 433.01.' */
	precode.gravarMeiosPagamento(req, res);
});
router.get('/produtos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Com consultar=S: produtos da Precode (lista, saldo e preço) da empresa (ou de todas), ou de um produto do SAX (produto), separados em cadastrados e não cadastrados no SAX. Exige 433.01.' */
	precode.produtos(req, res);
});
router.get('/exportacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Planilha de produtos (colunas do desktop, com as características): grupo, subgrupo, marca, categoria, grade, ativos=S, destacados=S, de/ate (recadastro). Exige 009.01.' */
	precode.exportacao(req, res);
});
router.get('/importacao/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Empresas que importam produtos e grades da Precode. Exige 009.02.' */
	precode.importacaoOpcoes(req, res);
});
router.get('/importacao/consulta', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Consulta o produto na Precode (v3) pelo SKU (tipo=sku) ou pelo código agrupador (tipo=agrupador) e mostra o que será cadastrado, com os problemas que impedem. Exige 009.02.' */
	precode.importacaoConsulta(req, res);
});
router.post('/importacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Integração Precode']
	   #swagger.description = 'Cadastra o produto (009.02) ou a grade (300.02) da Precode com vínculos, custo e fotos: { empresa, codigo, tipo, confirmacoes }. 409 com confirmar quando o cadastro pede confirmação. Exige 009.02.' */
	precode.importar(req, res);
});

module.exports = router;
