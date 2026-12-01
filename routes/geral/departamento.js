var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var departamento = require("../../controllers/geral/departamento");

router.get('/', verificarjwt, (req, res) => {
	departamento.index(req, res);
});

module.exports = router;
