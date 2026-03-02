var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var transacao = require("../../controllers/geral/transacoes");

/* GET transação */
router.get('/', verificarjwt, (req, res) => {
    transacao.index(req, res);
});

/* GET transação */
router.get('/:id', verificarjwt, (req, res) => {
    transacao.read(req, res);
});

/* PUT transacao */
router.put('/:id', verificarjwt, (req, res) => {
    transacao.update(req, res);
});

/* POST transacao */
router.post('/', verificarjwt, (req, res) => {
    transacao.create(req, res);
});

/* DELETE transacao */
router.delete('/:id', verificarjwt, async (req, res) => {
    transacao.delete(req, res);
});

router.get('/:id/series', verificarjwt, transacao.getSeriesByTransacao);

router.get('/:id/cfops', transacao.getCfopsByTransacao);

module.exports = router;
