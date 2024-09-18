var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var atividade = require("../../controllers/parametro/atividade");

/* GET atividades */
router.get('/', verificarjwt, (req, res) => {
	atividade.index(req, res);
});

/* GET atividade */
router.get('/:id', verificarjwt, (req, res) => {
	atividade.read(req, res);
});

module.exports = router;
