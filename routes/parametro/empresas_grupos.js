var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grupos = require("../../controllers/parametro/empresas_grupos");

/* Parâmetros e Configurações > Grupos de produtos por empresa */
router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Empresa que a tela já traz escolhida: a do login com "Exigir a empresa nos cadastros" em Sim, se estiver liberada ao usuário; senão 0.' */
	grupos.opcoes(req, res);
});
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
