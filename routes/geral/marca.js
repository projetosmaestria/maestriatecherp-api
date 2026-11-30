var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var marca = require("../../controllers/geral/marca");

/* GET marcas */
router.get('/', verificarjwt, (req, res) => {
	marca.index(req, res);
});

/* GET catálogo do filtro avançado da listagem (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	marca.filtros(req, res);
});

/* GET integrações ligadas que mostram campos no cadastro (antes de /:id) */
router.get('/contexto', verificarjwt, (req, res) => {
	marca.contexto(req, res);
});

/* Fotos da marca (controllers/geral/marca_fotos.js; gravam na hora) */
const fotos = require("../../controllers/geral/marca_fotos");
router.get('/:id/fotos', verificarjwt, (req, res) => fotos.fotos(req, res));
router.post('/:id/fotos', verificarjwt, (req, res) => fotos.fotoIncluir(req, res));
router.get('/:id/fotos/:foto', verificarjwt, (req, res) => fotos.foto(req, res));
router.put('/:id/fotos/:foto', verificarjwt, (req, res) => fotos.fotoAlterar(req, res));
router.delete('/:id/fotos/:foto', verificarjwt, (req, res) => fotos.fotoRemover(req, res));

/* GET marca */
router.get('/:id', verificarjwt, (req, res) => {
	marca.read(req, res);
});

/* PUT marca */
router.put('/:id', verificarjwt, (req, res) => {
	marca.update(req, res);
});

/* POST marca */
router.post('/', verificarjwt, (req, res) => {
	marca.create(req, res);
});

/* DELETE marca */
router.delete('/:id', verificarjwt, async (req, res) => {
	marca.delete(req, res);
});

module.exports = router;
