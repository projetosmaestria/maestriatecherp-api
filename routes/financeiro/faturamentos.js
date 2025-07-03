var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var faturamentos = require("../../controllers/financeiro/faturamentos");

/* GET Faturamentos */
router.get('/', verificarjwt, (req, res) => {
    faturamentos.index(req, res);
});

/* GET Faturamento */
router.get('/:id', verificarjwt, (req, res) => {
    faturamentos.read(req, res);
});

/* PUT Faturamento */
router.put('/:id', verificarjwt, (req, res) => {
    faturamentos.update(req, res);
});

/* POST Faturamento */
router.post('/', verificarjwt, (req, res) => {
    faturamentos.create(req, res);
});

/* DELETE Faturamento */
router.delete('/:id', verificarjwt, async (req, res) => {
    faturamentos.delete(req, res);
});

/* POST Transmitir */
router.post('/transmitir', verificarjwt, (req, res) => {
    faturamentos.transmitir(req, res);
});

module.exports = router;
