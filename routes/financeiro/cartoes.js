var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cartoes = require("../../controllers/financeiro/cartoes");

/* GET cartao */
router.get('/', verificarjwt, (req, res) => {
    cartoes.index(req, res);
});

/* GET cartaos */
router.get('/:id', verificarjwt, (req, res) => {
    cartoes.read(req, res);
});

/* PUT cartao */
router.put('/:id', verificarjwt, (req, res) => {
    cartoes.update(req, res);
});

/* POST cartao */
router.post('/', verificarjwt, (req, res) => {
    cartoes.create(req, res);
});

/* DELETE cartao */
router.delete('/:id', verificarjwt, async (req, res) => {
    cartoes.delete(req, res);
});

module.exports = router;
