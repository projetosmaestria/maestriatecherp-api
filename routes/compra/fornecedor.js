var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var fornecedor = require("../../controllers/compra/fornecedor");

/* GET fornecedors */
router.get('/', verificarjwt, (req, res) => {
	fornecedor.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	fornecedor.filtros(req, res);
});

/* GET fornecedor */
router.get('/:id', verificarjwt, (req, res) => {
	fornecedor.read(req, res);
});

/* PUT fornecedor */
router.put('/:id', verificarjwt, (req, res) => {
	fornecedor.update(req, res);
});

/* POST fornecedor */
router.post('/', verificarjwt, (req, res) => {
	fornecedor.create(req, res);
});

/* DELETE fornecedor */
router.delete('/:id', verificarjwt, async (req, res) => {
	fornecedor.delete(req, res);
});

module.exports = router;
