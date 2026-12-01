var express = require('express');
var router = express.Router();
//var verificarjwt = require("../../middlewares/verificarjwt");

const Chavenco = require('../../controllers/integracao/chavenco.js');

/* GET destaques. */
router.get('/destaques/', function (req, res) {
    Chavenco.destaques(req, res)
});

module.exports = router;
