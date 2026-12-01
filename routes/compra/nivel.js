var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var controller = require("../../controllers/compra/nivel");

/* GET níveis de margem (listagem e listas de outras telas, sem bloqueio de permissão) */
router.get('/', verificarjwt, (req, res) => {
	controller.index(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	controller.filtros(req, res);
});

/* GET nível */
router.get('/:id', verificarjwt, (req, res) => {
	controller.read(req, res);
});

/* POST nível */
router.post('/', verificarjwt, (req, res) => {
	controller.create(req, res);
});

/* PUT nível */
router.put('/:id', verificarjwt, (req, res) => {
	controller.update(req, res);
});

/* DELETE nível: códigos separados por vírgula (tudo ou nada) */
router.delete('/:id', verificarjwt, (req, res) => {
	controller.delete(req, res);
});

module.exports = router;
