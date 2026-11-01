var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var controller = require("../../controllers/compra/margem_adicional");

/* GET margens adicionais (listagem e listas de outras telas, sem bloqueio de permissão) */
router.get('/', verificarjwt, (req, res) => {
	controller.index(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	controller.filtros(req, res);
});

/* GET margem(ns) */
router.get('/:id', verificarjwt, (req, res) => {
	controller.read(req, res);
});

/* POST margem(ns) */
router.post('/', verificarjwt, (req, res) => {
	controller.create(req, res);
});

/* PUT margem(ns) */
router.put('/:id', verificarjwt, (req, res) => {
	controller.update(req, res);
});

/* DELETE margem(ns): códigos separados por vírgula (tudo ou nada) */
router.delete('/:id', verificarjwt, (req, res) => {
	controller.delete(req, res);
});

module.exports = router;
