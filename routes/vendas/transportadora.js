var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var transportadora = require("../../controllers/vendas/transportadora");

/* GET transportadoras */
router.get('/', verificarjwt, (req, res) => {
	transportadora.index(req, res);
});

/* GET transportadora */
router.get('/:id', verificarjwt, (req, res) => {
	transportadora.read(req, res);
});

/* PUT transportadora */
router.put('/:id', verificarjwt, (req, res) => {
	transportadora.update(req, res);
});

/* POST transportadora */
router.post('/', verificarjwt, (req, res) => {
	transportadora.create(req, res);
});

/* DELETE transportadora */
router.delete('/:id', verificarjwt, async (req, res) => {
	transportadora.delete(req, res);
});

module.exports = router;
