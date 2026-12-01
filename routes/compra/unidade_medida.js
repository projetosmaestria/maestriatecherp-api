var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var unidade_medida = require("../../controllers/compra/unidade_medida");

/* GET unidade_medidas */
router.get('/', verificarjwt, (req, res) => {
	unidade_medida.index(req, res);
});

/* GET catálogo do filtro avançado da listagem (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	unidade_medida.filtros(req, res);
});

/* GET integrações ligadas que mostram campos no cadastro (antes de /:id) */
router.get('/contexto', verificarjwt, (req, res) => {
	unidade_medida.contexto(req, res);
});

/* GET unidade_medida */
router.get('/:id', verificarjwt, (req, res) => {
	unidade_medida.read(req, res);
});

/* PUT unidade_medida */
router.put('/:id', verificarjwt, (req, res) => {
	unidade_medida.update(req, res);
});

/* POST unidade_medida */
router.post('/', verificarjwt, (req, res) => {
	unidade_medida.create(req, res);
});

/* DELETE unidade_medida */
router.delete('/:id', verificarjwt, async (req, res) => {
	unidade_medida.delete(req, res);
});

module.exports = router;
