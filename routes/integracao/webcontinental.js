var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");

const Pedido = require('../../controllers/integracao/webcontinental/pedidos');

/* GET pedidos. */
router.get('/pedido/', verificarjwt, function (req, res) {
    Pedido.index(req, res)
});

module.exports = router;
