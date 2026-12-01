var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var permissoes_modulo = require("../../controllers/vendas/permissoes_modulo");

/* GET permissoes_modulo */
router.get('/', verificarjwt, (req, res) => {
	permissoes_modulo.index(req, res);
});

/* GET permissoes_modulo */
router.get('/:id', verificarjwt, (req, res) => {
	permissoes_modulo.modulo(req, res);
});

module.exports = router;