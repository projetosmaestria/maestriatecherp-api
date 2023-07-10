var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var colaborador = require("../../controllers/vendas/colaborador");

/* GET colaboradores */
router.get('/', verificarjwt, (req, res) => {
	colaborador.index(req, res);
});

/* GET colaborador */
router.get('/:id', verificarjwt, (req, res) => {
	colaborador.read(req, res);
});

/* PUT colaborador */
router.put('/:id', verificarjwt, (req, res) => {
	colaborador.update(req, res);
});

/* POST colaborador */
router.post('/', verificarjwt, (req, res) => {
	colaborador.create(req, res);
});

/* DELETE colaborador */
router.delete('/:id', verificarjwt, async (req, res) => {
	colaborador.delete(req, res);
});

module.exports = router;
