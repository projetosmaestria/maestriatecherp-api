var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var pedido = require("../../controllers/vendas/pedido");

/* GET pedidos */
router.get('/', verificarjwt, (req, res) => {
	pedido.index(req, res);
});

/* GET pedido */
router.get('/:id', verificarjwt, (req, res) => {
	pedido.read(req, res);
});

/* PUT pedido */
router.put('/', verificarjwt, (req, res) => {
	pedido.update(req, res);
});

/* POST pedido */
router.post('/', verificarjwt, (req, res) => {
	pedido.create(req, res);
});

/* POST pedido/imposto */
router.post('/imposto', verificarjwt, (req, res) => {
	pedido.imposto(req, res);
});

/* DELETE pedido */
router.delete('/:id', verificarjwt, async (req, res) => {
	pedido.delete(req, res);
});

module.exports = router;
