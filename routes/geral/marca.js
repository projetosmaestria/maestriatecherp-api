var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var marca = require("../../controllers/geral/marca");

/* GET marcas */
router.get('/', verificarjwt, (req, res) => {
	marca.index(req, res);
});

/* GET marca */
router.get('/:id', verificarjwt, (req, res) => {
	marca.read(req, res);
});

/* PUT marca */
router.put('/:id', verificarjwt, (req, res) => {
	marca.update(req, res);
});

/* POST marca */
router.post('/', verificarjwt, (req, res) => {
	marca.create(req, res);
});

/* DELETE marca */
router.delete('/:id', verificarjwt, async (req, res) => {
	marca.delete(req, res);
});

module.exports = router;
