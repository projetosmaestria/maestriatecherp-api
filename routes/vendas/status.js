var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var status = require("../../controllers/vendas/status");

/* GET status */
router.get('/', verificarjwt, (req, res) => {
	status.index(req, res);
});

/* GET status/filtros: campos, operadores e filtros prontos do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	status.filtros(req, res);
});

/* GET status */
router.get('/:id', verificarjwt, (req, res) => {
	status.read(req, res);
});

/* PUT status */
router.put('/:id', verificarjwt, (req, res) => {
	status.update(req, res);
});

/* POST status */
router.post('/', verificarjwt, (req, res) => {
	status.create(req, res);
});

/* DELETE status */
router.delete('/:id', verificarjwt, async (req, res) => {
	status.delete(req, res);
});

module.exports = router;
