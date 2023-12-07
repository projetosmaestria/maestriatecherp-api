var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var caracteristica = require("../../controllers/geral/caracteristica");

/* GET características */
router.get('/', verificarjwt, (req, res) => {
	caracteristica.index(req, res);
});

/* GET características */
router.get('/:id', verificarjwt, (req, res) => {
	caracteristica.read(req, res);
});

/* PUT características */
router.put('/:id', verificarjwt, (req, res) => {
	caracteristica.update(req, res);
});

/* POST características */
router.post('/', verificarjwt, (req, res) => {
	caracteristica.create(req, res);
});

/* DELETE características */
router.delete('/:id', verificarjwt, async (req, res) => {
	caracteristica.delete(req, res);
});

module.exports = router;
