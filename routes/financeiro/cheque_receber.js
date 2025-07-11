var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cheque_receber = require("../../controllers/financeiro/cheque_receber");

/* GET Cheque receber */
router.get('/', verificarjwt, (req, res) => {
    cheque_receber.index(req, res);
});

/* GET Cheques receber */
router.get('/:id', verificarjwt, (req, res) => {
    cheque_receber.read(req, res);
});

/* PUT Cheque receber */
router.put('/:id', verificarjwt, (req, res) => {
    cheque_receber.update(req, res);
});

/* POST Cheque receber */
router.post('/', verificarjwt, (req, res) => {
    cheque_receber.create(req, res);
});

/* DELETE Cheque receber */
router.delete('/:id', verificarjwt, async (req, res) => {
    cheque_receber.delete(req, res);
});

module.exports = router;
