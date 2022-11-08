var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var permissoes = require("../../controllers/vendas/permissoes");

/* GET módulos */
router.get('/modulos', verificarjwt, (req, res) => {
	permissoes.modulos(req, res);
});

/* GET permisoes */
router.get('/:id', verificarjwt, (req, res) => {
	permissoes.index(req, res);
});

/* GET importar */
router.get('/importar/:id', verificarjwt, (req, res) => {
	permissoes.importar(req, res);
});

/* GET itens */
router.get('/itens/:modulo', verificarjwt, (req, res) => {
	permissoes.itens(req, res);
});

/* POST grupo */
router.post('/', verificarjwt, (req, res) => {
	permissoes.create(req, res);
});

/* DELETE grupo */
router.delete('/:id', verificarjwt, async (req, res) => {
	permissoes.delete(req, res);
});

module.exports = router;