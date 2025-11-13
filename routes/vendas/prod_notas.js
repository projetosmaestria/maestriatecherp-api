var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var prod_notas = require("../../controllers/vendas/prod_notas");

/* GET prod_notass */
router.get('/', verificarjwt, (req, res) => {
    prod_notas.index(req, res);
});

/* GET prod_notas */
router.get('/:id', verificarjwt, (req, res) => {
    prod_notas.read(req, res);
});

/* GET prod_notas por chave_mvto */
router.get('/chave_mvto/:chave_mvto', verificarjwt, (req, res) => {
    prod_notas.buscarPorChaveMvto(req, res);
});

/* PUT prod_notas */
router.put('/:id', verificarjwt, (req, res) => {
    prod_notas.update(req, res);
});

/* POST prod_notas */
router.post('/', verificarjwt, (req, res) => {
    prod_notas.create(req, res);
});

/* DELETE prod_notas */
router.delete('/:id', verificarjwt, async (req, res) => {
    prod_notas.delete(req, res);
});

module.exports = router;
