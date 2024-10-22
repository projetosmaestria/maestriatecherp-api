var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var subregiao = require("../../controllers/geral/subregiao");

/* GET subregiaos */
router.get('/', verificarjwt, (req, res) => {
	subregiao.index(req, res);
});

/* GET subregiao */
router.get('/:id', verificarjwt, (req, res) => {
	subregiao.read(req, res);
});

/* PUT subregiao */
router.put('/:id', verificarjwt, (req, res) => {
	subregiao.update(req, res);
});

/* POST subregiao */
router.post('/', verificarjwt, (req, res) => {
	subregiao.create(req, res);
});

/* DELETE subregiao */
router.delete('/:id', verificarjwt, async (req, res) => {
	subregiao.delete(req, res);
});

module.exports = router;
