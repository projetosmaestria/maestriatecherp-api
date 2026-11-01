var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var regiao = require("../../controllers/geral/regiao");

/* GET regiões */
router.get('/', verificarjwt, (req, res) => {
	regiao.index(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	regiao.filtros(req, res);
});

/* GET região */
router.get('/:id', verificarjwt, (req, res) => {
	regiao.read(req, res);
});

/* PUT região */
router.put('/:id', verificarjwt, (req, res) => {
	regiao.update(req, res);
});

/* POST região */
router.post('/', verificarjwt, (req, res) => {
	regiao.create(req, res);
});

/* DELETE região */
router.delete('/:id', verificarjwt, async (req, res) => {
	regiao.delete(req, res);
});

module.exports = router;
