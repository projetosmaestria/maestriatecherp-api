var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grupos = require("../../controllers/parametro/empresas_grupos");

/* Parâmetros e Configurações > Grupos de produtos por empresa */
router.get('/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Grupos de produtos da empresa (só empresas liberadas ao usuário).' */
	grupos.read(req, res);
});
router.put('/:filial', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Troca a lista de grupos da empresa (076.01): { grupos: [1, 5] }. Repetidos são ignorados; grupo inexistente responde 422.' */
	grupos.update(req, res);
});

module.exports = router;
