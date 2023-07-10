var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var subgrupo = require("../../controllers/geral/subgrupo");

/* GET subgrupo */
router.get('/', verificarjwt, (req, res) => {
	subgrupo.index(req, res);
});

/* GET subgrupo */
router.get('/:id', verificarjwt, (req, res) => {
	subgrupo.read(req, res);
});

/* PUT subgrupo */
router.put('/:id', verificarjwt, (req, res) => {
	subgrupo.update(req, res);
});

/* POST subgrupo */
router.post('/', verificarjwt, (req, res) => {
	subgrupo.create(req, res);
});

/* DELETE subgrupo */
router.delete('/:id', verificarjwt, async (req, res) => {
	subgrupo.delete(req, res);
});

module.exports = router;
