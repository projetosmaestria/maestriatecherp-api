var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var prod_clie = require("../../controllers/vendas/prod_clie");

/* GET prod_clie */
router.get('/', verificarjwt, (req, res) => {
    prod_clie.index(req, res);
});

/* GET prod_clie */
router.get('/:id', verificarjwt, (req, res) => {
    prod_clie.read(req, res);
});

/* PUT prod_clie */
router.put('/', verificarjwt, (req, res) => {
    prod_clie.update(req, res);
});

/* POST prod_clie */
router.post('/', verificarjwt, (req, res) => {
    prod_clie.create(req, res);
});

/* DELETE prod_clie */
router.delete('/:id', verificarjwt, async (req, res) => {
    prod_clie.delete(req, res);
});

module.exports = router;