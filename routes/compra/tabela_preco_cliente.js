var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tabela_preco = require("../../controllers/compra/tabela_preco_cliente");

/* GET tabela_precos_clientes */
router.get('/:id', verificarjwt, (req, res) => {
	tabela_preco.read(req, res);
});

/* POST tabela_precos_clientes */
router.post('/', verificarjwt, (req, res) => {
	tabela_preco.create(req, res);
});

/* DELETE tabela_precos_clientes */
router.delete('/:id', verificarjwt, async (req, res) => {
	tabela_preco.delete(req, res);
});

module.exports = router;
