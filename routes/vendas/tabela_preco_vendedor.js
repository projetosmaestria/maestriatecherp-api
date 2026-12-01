var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tabela_preco = require("../../controllers/vendas/tabela_preco_vendedor");

/* GET tab_preco_vendedor */
router.get('/', verificarjwt, (req, res) => {
	tabela_preco.index(req, res);
});

module.exports = router;