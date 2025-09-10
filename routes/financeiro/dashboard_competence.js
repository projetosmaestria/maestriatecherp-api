var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dashboard_competence = require("../../controllers/financeiro/dashboard_competencia");

router.get('/', verificarjwt, (req, res) => {
    dashboard_competence.index(req, res);
});

module.exports = router;
