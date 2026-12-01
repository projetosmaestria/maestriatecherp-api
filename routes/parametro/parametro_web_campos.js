var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var campos = require("../../controllers/parametro/parametro_web_campos");

/* GET campos */
router.get('/', verificarjwt, (req, res) => {
	campos.index(req, res);
});

/* PUT campos */
router.put('/', verificarjwt, (req, res) => {
	campos.update(req, res);
});

module.exports = router;
