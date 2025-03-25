var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var veiculos = require("../../controllers/geral/veiculos");

/* GET veiculos */
router.get('/', verificarjwt, (req, res) => {
    veiculos.index(req, res);
});

/* GET veiculos */
router.get('/:id', verificarjwt, (req, res) => {
    veiculos.read(req, res);
});

/* PUT veiculos */
router.put('/:id', verificarjwt, (req, res) => {
    veiculos.update(req, res);
});

/* POST veiculos */
router.post('/', verificarjwt, (req, res) => {
    veiculos.create(req, res);
});

/* DELETE veiculos */
router.delete('/:id', verificarjwt, async (req, res) => {
    veiculos.delete(req, res);
});

module.exports = router;
