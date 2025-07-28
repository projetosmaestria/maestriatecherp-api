var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var prod_lote = require("../../controllers/auxiliares/prod_lote");

/* GET prod_lote */
router.get('/', verificarjwt, (req, res) => {
    prod_lote.index(req, res);
});

/* GET prod_lote */
router.get('/:id', verificarjwt, (req, res) => {
    prod_lote.read(req, res);
});

/* GET prod_lote específico por lote */
router.get('/find/:lote', verificarjwt, (req, res) => {
    prod_lote.findByLote(req, res);
});

/* GET prod_lote específico por produto */
router.get('/produto/:produto', verificarjwt, (req, res) => {
    prod_lote.findByProduto(req, res);
});

/* PUT prod_lote */
router.put('/:id', verificarjwt, (req, res) => {
    prod_lote.update(req, res);
});

/* POST prod_lote */
router.post('/', verificarjwt, (req, res) => {
    prod_lote.create(req, res);
});

/* DELETE prod_lote */
router.delete('/:id', verificarjwt, async (req, res) => {
    prod_lote.delete(req, res);
});


module.exports = router;