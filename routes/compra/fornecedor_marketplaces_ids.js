var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var marketplace = require("../../controllers/compra/fornecedor_marketplaces_ids");

/* GET marketplaces */
router.get('/', verificarjwt, (req, res) => {
	marketplace.index(req, res);
});

/* GET marketplace */
router.get('/:id', verificarjwt, (req, res) => {
	marketplace.read(req, res);
});

/* PUT marketplace */
router.put('/:id', verificarjwt, (req, res) => {
	marketplace.update(req, res);
});

/* POST marketplace */
router.post('/', verificarjwt, (req, res) => {
	marketplace.create(req, res);
});

/* DELETE marketplace */
router.delete('/:id', verificarjwt, async (req, res) => {
	marketplace.delete(req, res);
});

module.exports = router;
