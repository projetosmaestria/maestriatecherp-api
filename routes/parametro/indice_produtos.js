var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var indice = require("../../controllers/parametro/indice_produtos");

/* Parâmetros e Configurações > Índice dos produtos indexados */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Índice dos produtos indexados']
	   #swagger.description = 'Índice que multiplica custos e preços dos produtos indexados (parametros.INDICE; 0 = nunca informado) e a quantidade desses produtos. Exige 066.01.' */
	indice.read(req, res);
});
router.put('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Índice dos produtos indexados']
	   #swagger.description = 'Grava o índice (maior que zero, com até três casas). Vale para todas as empresas. Exige 066.01.' */
	/* #swagger.parameters['body'] = { in: 'body', schema: { indice: 1.035 } } */
	indice.update(req, res);
});

module.exports = router;
