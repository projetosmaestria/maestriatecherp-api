var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var aniversariante = require("../../controllers/geral/aniversariante");

/* GET aniversariantes (clientes, contatos e sócios) — Clientes > Aniversariantes */
router.get('/', verificarjwt, (req, res) => {
	aniversariante.index(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	aniversariante.filtros(req, res);
});

module.exports = router;
