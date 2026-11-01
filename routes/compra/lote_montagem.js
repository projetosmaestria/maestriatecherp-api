var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var lote_montagem = require("../../controllers/compra/lote_montagem");

/* GET lote_montagem */
router.get('/', verificarjwt, (req, res) => {
    lote_montagem.index(req, res);
});

/* GET Verificar permissão de ação */
router.get('/permissao/:acao', verificarjwt, (req, res) => {
    lote_montagem.verificarPermissaoAcao(req, res);
});

/* GET lote_montagem */
router.get('/:id', verificarjwt, (req, res) => {
    lote_montagem.read(req, res);
});

/* POST lote_montagem/:id/efetivar — finaliza o lote e movimenta o estoque (rotina única de estoque) */
router.post('/:id/efetivar', verificarjwt, (req, res) => {
    lote_montagem.efetivar(req, res);
});

/* PUT lote_montagem */
router.put('/:id', verificarjwt, (req, res) => {
    lote_montagem.update(req, res);
});

/* POST lote_montagem */
router.post('/', verificarjwt, (req, res) => {
    lote_montagem.create(req, res);
});

/* DELETE lote_montagem */
router.delete('/:id', verificarjwt, async (req, res) => {
    lote_montagem.delete(req, res);
});

module.exports = router;
