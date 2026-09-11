var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var produto = require("../../controllers/compra/produto");

/* GET produtos */
router.get('/', verificarjwt, (req, res) => {
	produto.index(req, res);
});

/* GET foto */
router.get('/foto/:id', (req, res) => {
	produto.foto_download(req, res);
});

/* GET produto */
router.get('/:id', verificarjwt, (req, res) => {
	produto.read(req, res);
});

/* PUT produto */
router.put('/:id', verificarjwt, (req, res) => {
	produto.update(req, res);
});

/* POST produto */
router.post('/', verificarjwt, (req, res) => {
	produto.create(req, res);
});

/* POST foto */
router.post('/foto/:id_produto', verificarjwt, (req, res) => {
	produto.foto_upload(req, res);
});

/* DELETE produto */
router.delete('/:id', verificarjwt, async (req, res) => {
	produto.delete(req, res);
});

/* GET produto by codbarras */
router.get('/get_by_codbarras/:id', verificarjwt, (req, res) => {
	produto.read_by_codbarras(req, res);
});

/* POST upload de fotos */
router.post('/upload_fotos', verificarjwt, (req, res) => {
	produto.upload_fotos(req, res);
});

module.exports = router;
