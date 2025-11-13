var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var fichas_termo_itens = require("../../controllers/auxiliares/fichas_termo_itens");

/* GET fichas_termo_itens */
router.get('/', verificarjwt, (req, res) => {
    fichas_termo_itens.index(req, res);
});

/* GET fichas_termo_itens por ID */
router.get('/:id', verificarjwt, (req, res) => {
    fichas_termo_itens.read(req, res);
});

/* PUT fichas_termo_itens */
router.put('/:id', verificarjwt, (req, res) => {
    fichas_termo_itens.update(req, res);
});

/* POST fichas_termo_itens */
router.post('/', verificarjwt, (req, res) => {
    fichas_termo_itens.create(req, res);
});

/* DELETE fichas_termo_itens */
router.delete('/:id', verificarjwt, (req, res) => {
    fichas_termo_itens.delete(req, res);
});

router.get('/ficha/:ficha_termo_id', verificarjwt, (req, res) => {
    fichas_termo_itens.findByFichaTermoId(req, res);
});

module.exports = router;