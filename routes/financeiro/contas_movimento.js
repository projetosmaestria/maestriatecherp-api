var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var contas_movimento = require("../../controllers/financeiro/contas_movimento");

/* GET Contas Movimento */
router.get('/', verificarjwt, (req, res) => {
    contas_movimento.index(req, res);
});

/* GET Contas Movimento */
router.get('/:id', verificarjwt, (req, res) => {
    contas_movimento.read(req, res);
});

/* PUT Contas Movimento */
router.put('/:id', verificarjwt, (req, res) => {
    contas_movimento.update(req, res);
});

/* POST Contas Movimento */
router.post('/', verificarjwt, (req, res) => {
    contas_movimento.create(req, res);
});

/* DELETE Contas Movimento */
router.delete('/:id', verificarjwt, async (req, res) => {
    contas_movimento.delete(req, res);
});

module.exports = router;