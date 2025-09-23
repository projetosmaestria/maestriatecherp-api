var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var comp_lote = require("../../controllers/auxiliares/comp_lote");

/* GET comp_lote */
router.get('/', verificarjwt, (req, res) => {
    comp_lote.index(req, res);
});

/* GET comp_lote */
router.get('/:id', verificarjwt, (req, res) => {
    comp_lote.read(req, res);
});

/* GET comp_lote específico por lote */
router.get('/find/:lote', verificarjwt, (req, res) => {
    comp_lote.findByLote(req, res);
});

/* GET comp_lote específico por produto */
router.get('/produto/:produto', verificarjwt, (req, res) => {
    comp_lote.findByProduto(req, res);
});

/* PUT comp_lote */
router.put('/:id', verificarjwt, (req, res) => {
    comp_lote.update(req, res);
});

/* POST comp_lote */
router.post('/', verificarjwt, (req, res) => {
    comp_lote.create(req, res);
});

/* DELETE comp_lote */
router.delete('/', verificarjwt, async (req, res) => {
    comp_lote.delete(req, res);
});


module.exports = router;