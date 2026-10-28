var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var empresa = require("../../controllers/parametro/empresa");

/* GET empresas */
router.get('/', verificarjwt, (req, res) => {
	empresa.index(req, res);
});

/* GET logo da empresa (gravada pelo SAX desktop) */
router.get('/:id/logo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Empresas']
	   #swagger.description = 'Retorna a logo da empresa em base64 (campo LOGOMARCA; na falta dela, LOGONFE). Responde 204 quando a empresa não tem logo.' */
	empresa.logo(req, res);
});

/* GET empresa */
router.get('/:id', verificarjwt, (req, res) => {
	empresa.read(req, res);
});

/* PUT empresa */
router.put('/:id', verificarjwt, (req, res) => {
	empresa.update(req, res);
});

/* POST empresa */
router.post('/', verificarjwt, (req, res) => {
	empresa.create(req, res);
});

/* DELETE empresa */
router.delete('/:id', verificarjwt, async (req, res) => {
	empresa.delete(req, res);
});

module.exports = router;
