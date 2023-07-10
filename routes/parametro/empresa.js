var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var empresa = require("../../controllers/parametro/empresa");

/* GET empresas */
router.get('/', verificarjwt, (req, res) => {
	empresa.index(req, res);
});

/* GET empresa */
router.get('/:id', verificarjwt, (req, res) => {
	empresa.read(req, res);
});

module.exports = router;
