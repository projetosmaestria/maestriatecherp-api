var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var espaco_usado = require("../../controllers/parametro/espaco_usado");

/* GET espaco_usado */
router.get('/', verificarjwt, (req, res) => {
	espaco_usado.usado(req, res);
});

module.exports = router;
