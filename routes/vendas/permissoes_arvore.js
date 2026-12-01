var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var permissoes_arvore = require("../../controllers/vendas/permissoes_arvore");

/* GET árvore hierárquica de permissões */
router.get('/', verificarjwt, (req, res) => {
	permissoes_arvore.index(req, res);
});

module.exports = router;
