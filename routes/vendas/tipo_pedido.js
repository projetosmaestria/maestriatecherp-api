var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tipo_pedido = require("../../controllers/vendas/tipo_pedido");

/* GET tipo_pedidos */
router.get('/', verificarjwt, (req, res) => {
	tipo_pedido.index(req, res);
});

/* GET tipo_pedido */
router.get('/:id', verificarjwt, (req, res) => {
	tipo_pedido.read(req, res);
});

/* PUT tipo_pedido (codigo na URL; telas antigas enviam o codigo no corpo) */
router.put('/:id', verificarjwt, (req, res) => {
	tipo_pedido.update(req, res);
});

router.put('/', verificarjwt, (req, res) => {
	tipo_pedido.update(req, res);
});

/* POST tipo_pedido */
router.post('/', verificarjwt, (req, res) => {
	tipo_pedido.create(req, res);
});

/* DELETE tipo_pedido */
router.delete('/:id', verificarjwt, async (req, res) => {
	tipo_pedido.delete(req, res);
});

module.exports = router;
