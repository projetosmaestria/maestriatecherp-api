var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var contas_receber = require("../../controllers/financeiro/contas_receber");

/* GET Contas Receber */
router.get('/', verificarjwt, (req, res) => {
    contas_receber.index(req, res);
});

/* GET Contas Receber */
router.get('/:id', verificarjwt, (req, res) => {
    contas_receber.read(req, res);
});

/* PUT Contas Receber */
router.put('/:id', verificarjwt, (req, res) => {
    contas_receber.update(req, res);
});

/* POST Contas Receber */
router.post('/', verificarjwt, (req, res) => {
    contas_receber.create(req, res);
});

/* DELETE Contas Receber */
router.delete('/:id', verificarjwt, async (req, res) => {
    contas_receber.delete(req, res);
});

module.exports = router;
