var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var class_fiscal = require("../../controllers/geral/class_fiscal");

/* GET classificações fiscais */
router.get('/', verificarjwt, (req, res) => {
	class_fiscal.index(req, res);
});

/* GET classificação fiscais */
router.get('/:id', verificarjwt, (req, res) => {
	class_fiscal.read(req, res);
});

module.exports = router;
