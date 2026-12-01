var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var parametros = require("../../controllers/parametro/parametros_sistema");

/* Parâmetros > Parâmetros do sistema: parâmetros do desktop usados pelas telas, por assunto (sistema e por empresa) */
router.get('/', verificarjwt, (req, res) => parametros.index(req, res));
router.get('/empresa/:filial', verificarjwt, (req, res) => parametros.empresa(req, res));
router.put('/sistema', verificarjwt, (req, res) => parametros.gravarSistema(req, res));
router.put('/empresa/:filial', verificarjwt, (req, res) => parametros.gravarEmpresa(req, res));

module.exports = router;
