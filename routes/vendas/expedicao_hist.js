var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var controller = require("../../controllers/vendas/expedicao_hist");

/* GET histórico de expedição por ID e NF */
router.get('/:expedicao_id/:numero_nf', verificarjwt, (req, res) => {
    controller.index(req, res);
});

/* POST novo histórico */
router.post('/', verificarjwt, (req, res) => {
    controller.create(req, res);
});

module.exports = router;
