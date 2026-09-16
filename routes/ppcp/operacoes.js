var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var operacoes = require("../../controllers/ppcp/operacoes");

/* GET operacoes */
router.get('/', verificarjwt, (req, res) => {
    operacoes.index(req, res);
});

/* GET painel de operacoes */
router.get('/painel', verificarjwt, (req, res) => {
    operacoes.painel(req, res);
});

/* POST apontamento em lote */
router.post('/apontamento_lote', verificarjwt, (req, res) => {
    operacoes.apontamentoLote(req, res);
});

/* GET engenharia do produto com estoques por setor */
router.get('/engenharia/:id', verificarjwt, (req, res) => {
    operacoes.engenhariaProduto(req, res);
});

/* GET operacoes por ID */
router.get('/:id', verificarjwt, (req, res) => {
    operacoes.read(req, res);
});

/* PUT operacoes */
router.put('/:id', verificarjwt, (req, res) => {
    operacoes.update(req, res);
});

/* POST operacoes */
router.post('/', verificarjwt, (req, res) => {
    operacoes.create(req, res);
});

/* DELETE operacoes */
router.delete('/:id', verificarjwt, (req, res) => {
    operacoes.delete(req, res);
});

module.exports = router;
