var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var motorista = require("../../controllers/geral/motorista");

/* GET motorista */
router.get('/', verificarjwt, (req, res) => {
    motorista.index(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => motorista.filtros(req, res));

/* GET motorista */
router.get('/:id', verificarjwt, (req, res) => {
    motorista.read(req, res);
});

/* PUT motorista */
router.put('/:id', verificarjwt, (req, res) => {
    motorista.update(req, res);
});

/* POST motorista */
router.post('/', verificarjwt, (req, res) => {
    motorista.create(req, res);
});

/* DELETE motorista */
router.delete('/:id', verificarjwt, async (req, res) => {
    motorista.delete(req, res);
});

module.exports = router;
