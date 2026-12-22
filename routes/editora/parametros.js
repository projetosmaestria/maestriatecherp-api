var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var parametros = require("../../controllers/editora/parametros");

/* Editora > Parâmetros gerais */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora']
	   #swagger.description = 'Empresas liberadas, status de contrato e os campos dos parâmetros gerais da Editora. Exige 460.01.' */
	parametros.opcoes(req, res);
});
router.get('/:empresa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora']
	   #swagger.description = 'Parâmetros da empresa (0 = nenhum status; <code>existe</code> = false quando ainda não foram gravados). Exige 460.01.' */
	parametros.read(req, res);
});
router.put('/:empresa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Editora']
	   #swagger.description = 'Grava os status que as rotinas da Editora aplicam ao contrato. Exige 460.01.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { inicial: 5, inadimplente: 7, recebimento: 5, ultima_edicao: 9 } } */
	parametros.update(req, res);
});

module.exports = router;
