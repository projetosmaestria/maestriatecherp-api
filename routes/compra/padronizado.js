var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var padronizado = require("../../controllers/compra/padronizado");

/* GET padronizados */
router.get('/', verificarjwt, (req, res) => {
	padronizado.index(req, res);
});

/* GET padronizado */
router.get('/:id', verificarjwt, (req, res) => {
	padronizado.read(req, res);
});

/* PUT padronizado */
router.put('/:id', verificarjwt, (req, res) => {
	padronizado.update(req, res);
});

/* POST padronizado */
router.post('/', verificarjwt, (req, res) => {
	padronizado.create(req, res);
});

/* DELETE padronizado */
router.delete('/:id', verificarjwt, async (req, res) => {
	padronizado.delete(req, res);
});

module.exports = router;
