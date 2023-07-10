var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tabela_preco = require("../../controllers/compra/tabela_preco");

/* GET tabela_precos */
router.get('/', verificarjwt, (req, res) => {
	tabela_preco.index(req, res);
});

/* GET tabela_preco */
router.get('/:id', verificarjwt, (req, res) => {
	tabela_preco.read(req, res);
});

/* PUT tabela_preco */
router.put('/:id', verificarjwt, (req, res) => {
	tabela_preco.update(req, res);
});

/* POST tabela_preco */
router.post('/', verificarjwt, (req, res) => {
	tabela_preco.create(req, res);
});

/* DELETE tabela_preco */
router.delete('/:id', verificarjwt, async (req, res) => {
	tabela_preco.delete(req, res);
});

module.exports = router;
