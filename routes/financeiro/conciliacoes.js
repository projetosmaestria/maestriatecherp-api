var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var conciliacoes = require("../../controllers/financeiro/conciliacoes");

// Rota para listar conciliações
router.get('/', verificarjwt, (req, res) => {
    conciliacoes.index(req, res);
});

router.put('/conciliar/:id', verificarjwt, (req, res) => {
    conciliacoes.conciliar(req, res); // Isso chama a função que corrigimos acima
});

router.put('/desconciliar/:id', verificarjwt, (req, res) => {
    conciliacoes.desconciliar(req, res); // Isso chama a função que corrigimos acima
});

// Rota para deletar (se necessário)
router.delete('/:id', verificarjwt, async (req, res) => {
    conciliacoes.delete(req, res);
});

module.exports = router;