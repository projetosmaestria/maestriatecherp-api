var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var bloqueio = require("../../controllers/parametro/parametros");

/* GET colaboradores */
router.get('/', verificarjwt, (req, res) => {
	bloqueio.index(req, res);
});

module.exports = router;