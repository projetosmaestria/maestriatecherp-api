var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grupo = require("../../controllers/geral/grupo");

/* GET grupos */
router.get('/', verificarjwt, (req, res) => {
	grupo.index(req, res);
});

/* GET catálogo do filtro avançado da listagem (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	grupo.filtros(req, res);
});

/* GET integrações ligadas que mostram campos no cadastro (antes de /:id) */
router.get('/contexto', verificarjwt, (req, res) => {
	grupo.contexto(req, res);
});

/* GET grupo */
router.get('/:id', verificarjwt, (req, res) => {
	grupo.read(req, res);
});

/* PUT grupo */
router.put('/:id', verificarjwt, (req, res) => {
	grupo.update(req, res);
});

/* POST grupo */
router.post('/', verificarjwt, (req, res) => {
	grupo.create(req, res);
});

/* DELETE grupo */
router.delete('/:id', verificarjwt, async (req, res) => {
	grupo.delete(req, res);
});

module.exports = router;
