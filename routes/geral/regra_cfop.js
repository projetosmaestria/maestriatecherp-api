var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var regra_cfop = require("../../controllers/geral/regra_cfop");

/* GET regra_cfops */
router.get('/', verificarjwt, (req, res) => {
	regra_cfop.index(req, res);
});

/* GET regra_cfop */
router.get('/:id', verificarjwt, (req, res) => {
	regra_cfop.read(req, res);
});

/* PUT regra_cfop */
router.put('/:id', verificarjwt, (req, res) => {
	regra_cfop.update(req, res);
});

/* POST regra_cfop */
router.post('/', verificarjwt, (req, res) => {
	regra_cfop.create(req, res);
});

/* DELETE regra_cfop */
router.delete('/:id', verificarjwt, async (req, res) => {
	regra_cfop.delete(req, res);
});

module.exports = router;
