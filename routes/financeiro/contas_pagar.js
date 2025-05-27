var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var contas_pagar = require("../../controllers/financeiro/contas_pagar");

/* GET Contas Pagar */
router.get('/', verificarjwt, (req, res) => {
    contas_pagar.index(req, res);
});

/* GET Contas Pagar */
router.get('/:id', verificarjwt, (req, res) => {
    contas_pagar.read(req, res);
});

/* PUT Contas Pagar */
router.put('/:id', verificarjwt, (req, res) => {
    contas_pagar.update(req, res);
});

/* POST Contas Pagar */
router.post('/', verificarjwt, (req, res) => {
    contas_pagar.create(req, res);
});

/* DELETE Contas Pagar */
router.delete('/:id', verificarjwt, async (req, res) => {
    contas_pagar.delete(req, res);
});

module.exports = router;
