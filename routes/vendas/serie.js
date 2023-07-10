var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var serie = require("../../controllers/vendas/serie");

/* GET series */
router.get('/', verificarjwt, (req, res) => {
	serie.index(req, res);
});

/* GET serie */
router.get('/:id', verificarjwt, (req, res) => {
	serie.read(req, res);
});

/* PUT serie */
router.put('/:id', verificarjwt, (req, res) => {
	serie.update(req, res);
});

/* POST serie */
router.post('/', verificarjwt, (req, res) => {
	serie.create(req, res);
});

/* DELETE serie */
router.delete('/:id', verificarjwt, async (req, res) => {
	serie.delete(req, res);
});

module.exports = router;
