var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tipo_pedido = require("../../controllers/geral/tipo_pedido");

/* GET tipos de pedido */
router.get('/', verificarjwt, (req, res) => {
	tipo_pedido.index(req, res);
});

/* GET tipo de pedido */
router.get('/:id', verificarjwt, (req, res) => {
	tipo_pedido.read(req, res);
});

/* PUT tipo de pedido */
router.put('/:id', verificarjwt, (req, res) => {
	tipo_pedido.update(req, res);
});

/* POST tipo de pedido */
router.post('/', verificarjwt, (req, res) => {
	tipo_pedido.create(req, res);
});

/* DELETE tipo de pedido */
router.delete('/:id', verificarjwt, async (req, res) => {
	tipo_pedido.delete(req, res);
});

module.exports = router;
