var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var textos = require("../../controllers/parametro/textos_empresa");

/* Parâmetros e Configurações > Configurações: declaração, recibo, termo e holerite de cada empresa */
router.get('/:documento/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Textos dos documentos da empresa']
	   #swagger.description = 'Tags (por grupo), formatos e o texto sugerido do documento: <b>declaracao</b> (099.01), <b>recibo</b> (326.01), <b>termo</b> (334.01) ou <b>holerite</b> (140.01).' */
	textos.opcoes(req, res);
});
router.post('/:documento/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Textos dos documentos da empresa']
	   #swagger.description = 'Texto com as tags trocadas por dados de exemplo, sem gravar, e as tags que o documento não tem.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { forma: 'H', texto: 'Recebi de »A3[000] a importância de »A0[000].' } } */
	textos.previa(req, res);
});
router.get('/:documento/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Textos dos documentos da empresa']
	   #swagger.description = 'Texto gravado na empresa: { texto, forma (H = HTML, M = texto para matricial), configurado }. 404 quando a empresa não está liberada ao usuário.' */
	textos.read(req, res);
});
router.put('/:documento/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Textos dos documentos da empresa']
	   #swagger.description = 'Grava o texto da empresa (o mesmo do SAX desktop). Texto vazio deixa a empresa sem texto configurado.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { forma: 'H', texto: '<p>Recebi de »A3[000]...</p>', formulario_razao: false } } */
	textos.update(req, res);
});

module.exports = router;
