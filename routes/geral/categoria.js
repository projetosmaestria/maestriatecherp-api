var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var categoria = require("../../controllers/geral/categoria");

/* GET categorias */
router.get('/', verificarjwt, (req, res) => {
	categoria.index(req, res);
});

/* GET catálogo do filtro avançado da listagem (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	categoria.filtros(req, res);
});

/* GET integrações ligadas que mostram campos no cadastro (antes de /:id) */
router.get('/contexto', verificarjwt, (req, res) => {
	categoria.contexto(req, res);
});

/* GET categoria */
router.get('/:id', verificarjwt, (req, res) => {
	categoria.read(req, res);
});

/* PUT categoria */
router.put('/:id', verificarjwt, (req, res) => {
	categoria.update(req, res);
});

/* POST categoria */
router.post('/', verificarjwt, (req, res) => {
	categoria.create(req, res);
});

/* DELETE categoria */
router.delete('/:id', verificarjwt, async (req, res) => {
	categoria.delete(req, res);
});

module.exports = router;
