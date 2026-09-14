var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var pedido = require("../../controllers/vendas/pedido");

/* GET pedidos */
router.get('/', verificarjwt, (req, res) => {
	pedido.index(req, res);
});

/* GET pedidos */
router.get('/controlePedidos', verificarjwt, (req, res) => {
	pedido.controlePedidos(req, res);
});

/* GET dashboard pedidos */
router.get('/dashboard', verificarjwt, (req, res) => {
	pedido.dashboard(req, res);
});

/* GET produtosCliente  */
router.get('/produtoscliente', verificarjwt, (req, res) => {
	pedido.produtosCliente(req, res);
});

/* GET servicosCliente  */
router.get('/servicoscliente', verificarjwt, (req, res) => {
	pedido.servicosCliente(req, res);
});

/* GET produtosRede  */
router.get('/produtosrede', verificarjwt, (req, res) => {
	pedido.produtosRede(req, res);
});

/* POST Envio de email */
router.post('/enviar_email', verificarjwt, (req, res) => {
	pedido.enviar_email(req, res);
});

/* GET nota fiscal  */
router.get('/nota/:id', (req, res) => {
	pedido.nota(req, res);
});

router.get('/foto/:url', (req, res) => {
	pedido.foto(req, res);
});

router.get('/view/:id', (req, res) => {
	pedido.view(req, res);
});

/* POST encontrar pedido  */
router.post('/find', (req, res) => {
	pedido.find(req, res);
});

/* POST pedido/imposto */
router.post('/imposto', verificarjwt, (req, res) => {
	pedido.imposto(req, res);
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

/* DELETE pedido */
router.delete('/:id', verificarjwt, async (req, res) => {
	pedido.delete(req, res);
});

/* GET pedido/imprimir/configuracao */
router.get('/imprimir/configuracao', verificarjwt, (req, res) => {
	pedido.configuracao_impressao(req, res);
});

/* GET pedido/imprimir */
router.get('/imprimir/:id/:config', verificarjwt, (req, res) => {
	pedido.imprimir(req, res);
});

// / PUT pedido /
router.put('/:id', verificarjwt, (req, res) => {
	pedido.update(req, res);
});

module.exports = router;
