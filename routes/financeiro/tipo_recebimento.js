var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tipo_receb = require("../../controllers/financeiro/tipo_recebimento");

/* GET tipos recebimento */
router.get('/', verificarjwt, (req, res) => {
	tipo_receb.index(req, res);
});

/* GET tipo recebimento */
router.get('/:id', verificarjwt, (req, res) => {
	tipo_receb.read(req, res);
});

module.exports = router;
