var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var subgrupo = require("../../controllers/geral/subgrupo");

/* GET subgrupo */
router.get('/', verificarjwt, (req, res) => {
	subgrupo.index(req, res);
});

/* GET catálogo do filtro avançado da listagem (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	subgrupo.filtros(req, res);
});

/* GET integrações ligadas que mostram campos no cadastro (antes de /:id) */
router.get('/contexto', verificarjwt, (req, res) => {
	subgrupo.contexto(req, res);
});

/* GET subgrupo */
router.get('/:id', verificarjwt, (req, res) => {
	subgrupo.read(req, res);
});

/* PUT subgrupo */
router.put('/:id', verificarjwt, (req, res) => {
	subgrupo.update(req, res);
});

/* POST subgrupo */
router.post('/', verificarjwt, (req, res) => {
	subgrupo.create(req, res);
});

/* DELETE subgrupo */
router.delete('/:id', verificarjwt, async (req, res) => {
	subgrupo.delete(req, res);
});

module.exports = router;
