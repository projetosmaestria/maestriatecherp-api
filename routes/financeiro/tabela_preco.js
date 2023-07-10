var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tabela_preco = require("../../controllers/financeiro/tabela_preco");

/* GET tabela de preços */
router.get('/', verificarjwt, (req, res) => {
	tabela_preco.index(req, res);
});

/* GET tabela de preços de clientes */
router.get('/produto/:opc/:id', verificarjwt, (req, res) => {
	tabela_preco.produto(req, res);
});

/* GET tabela de preços */
router.get('/:id', verificarjwt, (req, res) => {
	tabela_preco.read(req, res);
});

/* PUT tabela de preços */
router.put('/:id', verificarjwt, (req, res) => {
	tabela_preco.update(req, res);
});

/* POST tabela de preços */
router.post('/', verificarjwt, (req, res) => {
	tabela_preco.create(req, res);
});

/* DELETE tabela de preços */
router.delete('/:id', verificarjwt, async (req, res) => {
	tabela_preco.delete(req, res);
});

module.exports = router;
