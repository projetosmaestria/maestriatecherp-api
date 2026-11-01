var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var rede_grupo = require("../../controllers/geral/rede_grupo");

/* GET redes de grupo */
router.get('/', verificarjwt, (req, res) => {
	rede_grupo.index(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	rede_grupo.filtros(req, res);
});

/* GET rede de grupo */
router.get('/:id', verificarjwt, (req, res) => {
	rede_grupo.read(req, res);
});

/* PUT rede de grupo */
router.put('/:id', verificarjwt, (req, res) => {
	rede_grupo.update(req, res);
});

/* POST rede de grupo */
router.post('/', verificarjwt, (req, res) => {
	rede_grupo.create(req, res);
});

/* DELETE rede de grupo */
router.delete('/:id', verificarjwt, async (req, res) => {
	rede_grupo.delete(req, res);
});

module.exports = router;
