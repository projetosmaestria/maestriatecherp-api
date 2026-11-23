var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var prod_setor = require("../../controllers/auxiliares/prod_setor");

/* GET prod_setor */
router.get('/', verificarjwt, (req, res) => {
    prod_setor.index(req, res);
});

/* GET saldos dos produtos num setor (produto sem linha = 0) */
router.get('/saldos', verificarjwt, (req, res) => {
    prod_setor.saldos(req, res);
});

/* GET prod_setor */
router.get('/:id', verificarjwt, (req, res) => {
    prod_setor.read(req, res);
});

/* GET prod_setor específico por produto e setor */
router.get('/find/:produto/:setor', verificarjwt, (req, res) => {
    prod_setor.findByProdutoSetor(req, res);
});

/* PUT prod_setor */
router.put('/:id', verificarjwt, (req, res) => {
    prod_setor.update(req, res);
});

/* POST prod_setor */
router.post('/', verificarjwt, (req, res) => {
    prod_setor.create(req, res);
});

/* DELETE prod_setor */
router.delete('/:id', verificarjwt, async (req, res) => {
    prod_setor.delete(req, res);
});


module.exports = router;
