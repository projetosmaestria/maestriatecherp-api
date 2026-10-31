const express = require('express');
const router = express.Router();
const verificarjwt = require("../../middlewares/verificarjwt");
const { exigir } = require('../../middlewares/permissao_ppcp');
const ordensProducao = require("../../controllers/ppcp/ordens_producao");

// GET ordens de produção
router.get('/', verificarjwt, (req, res) => {
    ordensProducao.index(req, res);
});

// GET ordem de produção por ID
router.get('/:id', verificarjwt, (req, res) => {
    ordensProducao.read(req, res);
});

// POST encerrar ordem de produção (baixa de estoque dos componentes + situação = Encerrada)
router.post('/:id/encerrar', verificarjwt, exigir('424.06'), (req, res) => {
    ordensProducao.encerrar(req, res);
});

// PUT ordem de produção
router.put('/:id', verificarjwt, exigir('424.03'), (req, res) => {
    ordensProducao.update(req, res);
});

// POST ordem de produção
router.post('/', verificarjwt, exigir('424.02'), (req, res) => {
    ordensProducao.create(req, res);
});

// DELETE ordem de produção
router.delete('/:id', verificarjwt, exigir('424.11'), (req, res) => {
    ordensProducao.delete(req, res);
});

module.exports = router;
