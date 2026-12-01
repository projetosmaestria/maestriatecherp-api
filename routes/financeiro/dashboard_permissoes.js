var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var permissoes = require("../../controllers/financeiro/dashboard_permissoes");

/* GET Verificar permissão de dashboard */
router.get('/:tipo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Verifica a permissão de acesso aos dashboards financeiros (Códigos 720 a 725).` */
    permissoes.verificar(req, res);
});

module.exports = router;
