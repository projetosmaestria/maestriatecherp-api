var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var plano_financ = require("../../controllers/financeiro/plano_financeiro");

/* GET planos */
router.get('/', verificarjwt, (req, res) => {
	plano_financ.index(req, res);
});

/* GET plano */
router.get('/:id', verificarjwt, (req, res) => {
	plano_financ.read(req, res);
});

module.exports = router;
