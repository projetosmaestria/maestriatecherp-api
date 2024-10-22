var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var regiao = require("../../controllers/geral/regiao");

/* GET regiões */
router.get('/', verificarjwt, (req, res) => {
	regiao.index(req, res);
});

/* GET região */
router.get('/:id', verificarjwt, (req, res) => {
	regiao.read(req, res);
});

module.exports = router;
