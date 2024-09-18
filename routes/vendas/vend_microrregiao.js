var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var microrregiao = require("../../controllers/vendas/vend_microregiao");

/* GET microrregiões */
router.get('/', verificarjwt, (req, res) => {
	microrregiao.index(req, res);
});

/* GET microrregião */
router.get('/:id', verificarjwt, (req, res) => {
	microrregiao.read(req, res);
});

/* PUT microrregião */
router.put('/:id', verificarjwt, (req, res) => {
	microrregiao.update(req, res);
});

/* POST microrregião */
router.post('/', verificarjwt, (req, res) => {
	microrregiao.create(req, res);
});

/* DELETE microrregião */
router.delete('/:id', verificarjwt, async (req, res) => {
	microrregiao.delete(req, res);
});

module.exports = router;
