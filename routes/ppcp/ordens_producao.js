const express = require('express');
const router = express.Router();
const verificarjwt = require("../../middlewares/verificarjwt");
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
router.post('/:id/encerrar', verificarjwt, (req, res) => {
    ordensProducao.encerrar(req, res);
});

// PUT ordem de produção
router.put('/:id', verificarjwt, (req, res) => {
    ordensProducao.update(req, res);
});

// POST ordem de produção
router.post('/', verificarjwt, (req, res) => {
    ordensProducao.create(req, res);
});

// DELETE ordem de produção
router.delete('/:id', verificarjwt, (req, res) => {
    ordensProducao.delete(req, res);
});

module.exports = router;
