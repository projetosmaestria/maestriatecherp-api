var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var mvto_tributo = require("../../controllers/financeiro/mvto_tributo");

/* POST mvto_tributos */
router.post('/', verificarjwt, (req, res) => {
    mvto_tributo.create(req, res);
});

module.exports = router;
