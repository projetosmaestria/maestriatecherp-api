var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var centro_custo = require("../../controllers/financeiro/centro_custo");

/* GET centro de custos */
router.get('/', verificarjwt, (req, res) => {
	centro_custo.index(req, res);
});

/* GET centro de custo */
router.get('/:id', verificarjwt, (req, res) => {
	centro_custo.read(req, res);
});

/* PUT centro de custo */
router.put('/:id', verificarjwt, (req, res) => {
	centro_custo.update(req, res);
});

/* POST centro de custo */
router.post('/', verificarjwt, (req, res) => {
	centro_custo.create(req, res);
});

/* DELETE centro de custo */
router.delete('/:id', verificarjwt, async (req, res) => {
	centro_custo.delete(req, res);
});

module.exports = router;
