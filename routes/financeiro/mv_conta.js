var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var mv_conta = require("../../controllers/financeiro/mv_conta");

/* GET Movimento de Contas */
router.get('/', verificarjwt, (req, res) => {
    mv_conta.index(req, res);
});

/* GET Movimento de Contas */
router.get('/:id', verificarjwt, (req, res) => {
    mv_conta.read(req, res);
});

/* PUT Movimento de Contas */
router.put('/:id', verificarjwt, (req, res) => {
    mv_conta.update(req, res);
});

/* POST Movimento de Contas */
router.post('/', verificarjwt, (req, res) => {
    mv_conta.create(req, res);
});

/* DELETE Movimento de Contas */
router.delete('/:id', verificarjwt, async (req, res) => {
    mv_conta.delete(req, res);
});

module.exports = router;