var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tipo_veiculo = require("../../controllers/geral/tipo_veiculo");

/* GET tipo_veiculo */
router.get('/', verificarjwt, (req, res) => {
    tipo_veiculo.index(req, res);
});

/* GET tipo_veiculo */
router.get('/:id', verificarjwt, (req, res) => {
    tipo_veiculo.read(req, res);
});

/* PUT tipo_veiculo */
router.put('/:id', verificarjwt, (req, res) => {
    tipo_veiculo.update(req, res);
});

/* POST tipo_veiculo */
router.post('/', verificarjwt, (req, res) => {
    tipo_veiculo.create(req, res);
});

/* DELETE tipo_veiculo */
router.delete('/:id', verificarjwt, async (req, res) => {
    tipo_veiculo.delete(req, res);
});

module.exports = router;