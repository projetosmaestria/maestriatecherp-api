var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tipo_os = require("../../controllers/vendas/tipo_os");

/* GET tipo_os */
router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas'] */
	/* #swagger.description = `Tipos de OS, para o campo tipo_os da ordem de serviço do cliente (POST /pedidos_venda com tipo 3).` */
    tipo_os.index(req, res);
});

/* GET tipo_os */
router.get('/:id', verificarjwt, (req, res) => {
    tipo_os.read(req, res);
});

/* PUT tipo_os */
router.put('/', verificarjwt, (req, res) => {
    tipo_os.update(req, res);
});

/* POST tipo_os */
router.post('/', verificarjwt, (req, res) => {
    tipo_os.create(req, res);
});

/* DELETE tipo_os */
router.delete('/:id', verificarjwt, async (req, res) => {
    tipo_os.delete(req, res);
});

module.exports = router;