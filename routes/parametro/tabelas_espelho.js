var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var espelho = require("../../controllers/parametro/tabelas_espelho");

/* Parâmetros e Configurações > Atualizar tabelas espelho */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Diferenças de estrutura entre as tabelas espelho do SPED e as de origem (715.01). Só leitura.' */
	espelho.index(req, res);
});
router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Deixa a estrutura das tabelas espelho igual à da origem, sem apagar as notas (715.01). Devolve o resultado por tabela; 409 se já estiver em execução.' */
	espelho.atualizar(req, res);
});

module.exports = router;
