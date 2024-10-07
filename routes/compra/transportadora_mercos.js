var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var transportadora = require("../../controllers/compra/transportadora_mercos");

/* GET transportadoras */
router.get('/:fornecedor_id', verificarjwt, (req, res) => {
	transportadora.index(req, res);
});

/* GET transportadora */
router.get('/:fornecedor_id/:id', verificarjwt, (req, res) => {
	transportadora.read(req, res);
});

/* PUT transportadora */
router.put('/:fornecedor_id/:id', verificarjwt, (req, res) => {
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
