var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grade = require("../../controllers/geral/grade_cadastro");

/* GET grades */
router.get('/', verificarjwt, (req, res) => {
	grade.index(req, res);
});

/* GET grade */
router.get('/:id', verificarjwt, (req, res) => {
	grade.read(req, res);
});

/* PUT grade */
router.put('/:id', verificarjwt, (req, res) => {
	grade.update(req, res);
});

/* POST grade */
router.post('/', verificarjwt, (req, res) => {
	grade.create(req, res);
});

/* DELETE grade */
router.delete('/:id', verificarjwt, async (req, res) => {
	grade.delete(req, res);
});

module.exports = router;
