var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var fichas_termo = require("../../controllers/auxiliares/fichas_termo");

/* GET fichas_termo */
router.get('/', verificarjwt, (req, res) => {
    fichas_termo.index(req, res);
});

/* GET fichas_termo por ID */
router.get('/:id', verificarjwt, (req, res) => {
    fichas_termo.read(req, res);
});

/* PUT fichas_termo */
router.put('/:id', verificarjwt, (req, res) => {
    fichas_termo.update(req, res);
});

/* POST fichas_termo */
router.post('/', verificarjwt, (req, res) => {
    fichas_termo.create(req, res);
});

/* DELETE fichas_termo */
router.delete('/:id', verificarjwt, (req, res) => {
    fichas_termo.delete(req, res);
});

module.exports = router;