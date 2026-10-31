var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var { exigir } = require('../../middlewares/permissao_ppcp');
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
router.post('/apontamento_lote', verificarjwt, exigir('400.10'), (req, res) => {
    operacoes.apontamentoLote(req, res);
});

/* GET produtos substitutos do mesmo grupo */
router.get('/produtos-substitutos', verificarjwt, (req, res) => {
    operacoes.produtosSubstitutos(req, res);
});

/* POST substituir produto na ordem de producao */
router.post('/substituir-produto', verificarjwt, exigir('424.03'), (req, res) => {
    operacoes.substituirProduto(req, res);
});

/* POST gerar solicitacao de transferencia para a OP */
router.post('/solicitar-transferencia', verificarjwt, exigir('424.05'), (req, res) => {
    operacoes.solicitarTransferencia(req, res);
});

/* POST consulta de estoques de produtos por setor */
router.post('/estoque-setor', verificarjwt, (req, res) => {
    operacoes.estoqueProdutosSetor(req, res);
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
router.put('/:id', verificarjwt, exigir('1007.03'), (req, res) => {
    operacoes.update(req, res);
});

/* POST operacoes */
router.post('/', verificarjwt, exigir('1007.02'), (req, res) => {
    operacoes.create(req, res);
});

/* DELETE operacoes */
router.delete('/:id', verificarjwt, exigir('1007.04'), (req, res) => {
    operacoes.delete(req, res);
});

module.exports = router;
