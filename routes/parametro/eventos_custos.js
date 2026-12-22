var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var eventos = require("../../controllers/parametro/eventos_custos");

/* Parâmetros e Configurações > Eventos de custos e preços */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Alterações de custo, margem e preço por produto e tabela (338.01): texto, data_inicio, data_fim, origem (CP, CS, PR, CM, G, P, FE, RA, RC, RE), tabela, usuario, produto, avancado (JSON), colunas=a,b, ordem, offset, limit, somente_total=1.' */
	eventos.index(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'Catálogo do filtro avançado, opções dos filtros rápidos e casas decimais do valor unitário.' */
	eventos.filtros(req, res);
});
router.get('/:id', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Parâmetros']
	   #swagger.description = 'O evento, o anterior do mesmo produto e tabela de preços e, nas compras e produções, a composição do custo médio.' */
	eventos.read(req, res);
});

module.exports = router;
