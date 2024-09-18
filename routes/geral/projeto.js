var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var projeto = require("../../controllers/geral/projeto");

/* GET projetos */
router.get('/', verificarjwt, (req, res) => {
	projeto.index(req, res);
});

/* GET rede de grupo */
router.get('/:id', verificarjwt, (req, res) => {
	projeto.read(req, res);
});

module.exports = router;
