var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var atividade = require("../../controllers/geral/projeto_atividade");

/* GET projetos */
router.get('/', verificarjwt, (req, res) => {
	atividade.index(req, res);
});

module.exports = router;
