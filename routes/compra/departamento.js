var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var departamento = require("../../controllers/compra/departamento");

/* GET departamentos */
router.get('/', verificarjwt, (req, res) => {
	departamento.index(req, res);
});

/* GET catálogo do filtro avançado da listagem (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => departamento.filtros(req, res));

/* GET departamento */
router.get('/:id', verificarjwt, (req, res) => {
	departamento.read(req, res);
});

/* PUT departamento */
router.put('/:id', verificarjwt, (req, res) => {
	departamento.update(req, res);
});

/* POST departamento */
router.post('/', verificarjwt, (req, res) => {
	departamento.create(req, res);
});

/* DELETE departamento */
router.delete('/:id', verificarjwt, async (req, res) => {
	departamento.delete(req, res);
});

module.exports = router;
