var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cheque_pagar = require("../../controllers/financeiro/cheque_pagar");

/* GET Cheque Pagar */
router.get('/', verificarjwt, (req, res) => {
    cheque_pagar.index(req, res);
});

/* GET Cheques Pagar */
router.get('/:id', verificarjwt, (req, res) => {
    cheque_pagar.read(req, res);
});

/* PUT Cheque Pagar */
router.put('/:id', verificarjwt, (req, res) => {
    cheque_pagar.update(req, res);
});

/* POST Cheque Pagar */
router.post('/', verificarjwt, (req, res) => {
    cheque_pagar.create(req, res);
});

/* DELETE Cheque Pagar */
router.delete('/:id', verificarjwt, async (req, res) => {
    cheque_pagar.delete(req, res);
});

module.exports = router;
