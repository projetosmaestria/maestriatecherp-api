var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var expedicao = require("../../controllers/vendas/expedicao");

/* GET expedições */
router.get('/', verificarjwt, (req, res) => {
	expedicao.index(req, res);
});

router.get('/:id', verificarjwt, (req, res) => {
	expedicao.read(req, res);
});

router.post('/nf/:id', verificarjwt, (req, res) => {
	expedicao.nf_entregue(req, res);
});

module.exports = router;
