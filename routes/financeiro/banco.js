var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var banco = require("../../controllers/financeiro/banco");

/* GET bancos */
router.get('/', verificarjwt, (req, res) => {
	banco.index(req, res);
});

/* GET banco */
router.get('/:id', verificarjwt, (req, res) => {
	banco.read(req, res);
});

module.exports = router;
