var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var eventos = require("../../controllers/parametro/eventos_impressao");

/* Parâmetros e Configurações > Eventos de impressão de usuário */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Relatórios impressos por usuário (065.01): texto (código do registro, relatório ou computador), data_inicio, data_fim, modulo, usuario, avancado (JSON), colunas=a,b, ordem, offset, limit, somente_total=1.' */
	eventos.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Catálogo do filtro avançado e opções de módulo e usuário (só os que têm impressões).' */
	eventos.filtros(req, res);
});

module.exports = router;
