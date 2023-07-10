var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var categoria = require("../../controllers/geral/categoria");

/* GET categorias */
router.get('/', verificarjwt, (req, res) => {
	categoria.index(req, res);
});

/* GET categoria */
router.get('/:id', verificarjwt, (req, res) => {
	categoria.read(req, res);
});

/* PUT categoria */
router.put('/:id', verificarjwt, (req, res) => {
	categoria.update(req, res);
});

/* POST categoria */
router.post('/', verificarjwt, (req, res) => {
	categoria.create(req, res);
});

/* DELETE categoria */
router.delete('/:id', verificarjwt, async (req, res) => {
	categoria.delete(req, res);
});

module.exports = router;
