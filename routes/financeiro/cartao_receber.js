var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cartao_receber = require("../../controllers/financeiro/cartao_receber");

/* GET cartao receber */
router.get('/', verificarjwt, (req, res) => {
    cartao_receber.index(req, res);
});

/* GET cartaos receber */
router.get('/:id', verificarjwt, (req, res) => {
    cartao_receber.read(req, res);
});

/* PUT cartao receber */
router.put('/:id', verificarjwt, (req, res) => {
    cartao_receber.update(req, res);
});

/* POST cartao receber */
router.post('/', verificarjwt, (req, res) => {
    cartao_receber.create(req, res);
});

/* DELETE cartao receber */
router.delete('/:id', verificarjwt, async (req, res) => {
    cartao_receber.delete(req, res);
});

module.exports = router;
