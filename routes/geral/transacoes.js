var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var transacao = require("../../controllers/geral/transacoes");

/* GET transação */
router.get('/', verificarjwt, (req, res) => {
    transacao.index(req, res);
});

/* GET todas as configurações da transação (pelo ID) */
router.get('/:id/configuracoes', verificarjwt, transacao.configuracoes);

/* GET transação (pelo ID; o código se repete entre filiais) */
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

router.get('/:id/cfops', verificarjwt, transacao.getCfopsByTransacao);

module.exports = router;
