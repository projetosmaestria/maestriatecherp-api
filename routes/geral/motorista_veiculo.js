var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var motorista_veiculo = require("../../controllers/geral/motorista_veiculo");

/* GET motorista_veicul */
router.get('/', verificarjwt, (req, res) => {
    motorista_veiculo.index(req, res);
});

/* GET motorista_veiculo */
router.get('/:id', verificarjwt, (req, res) => {
    motorista_veiculo.read(req, res);
});

/* PUT motorista_veiculo */
router.put('/:id', verificarjwt, (req, res) => {
    motorista_veiculo.update(req, res);
});

/* POST motorista_veiculo */
router.post('/', verificarjwt, (req, res) => {
    motorista_veiculo.create(req, res);
});

/* DELETE motorista_veiculo */
router.delete('/:id', verificarjwt, async (req, res) => {
    motorista_veiculo.delete(req, res);
});

module.exports = router;
