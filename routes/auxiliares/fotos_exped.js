var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var fotos_exped = require("../../controllers/auxiliares/fotos_exped");

/* GET fotos_exped */
router.get('/', verificarjwt, (req, res) => {
    fotos_exped.index(req, res);
});

/* GET fotos_exped por ID */
router.get('/:id', verificarjwt, (req, res) => {
    fotos_exped.read(req, res);
});

/* GET fotos_exped por expedicao_id */
router.get('/expedicao/:expedicao_id', verificarjwt, (req, res) => {
    fotos_exped.getByExpedicao(req, res);
});

/* NOVA ROTA: GET imagem da foto */
router.get('/imagem/:expedicao_id/:nome_arquivo', verificarjwt, (req, res) => {
    fotos_exped.getImagem(req, res);
});

/* PUT fotos_exped */
router.put('/:id', verificarjwt, (req, res) => {
    fotos_exped.update(req, res);
});

/* POST fotos_exped */
router.post('/', verificarjwt, (req, res) => {
    fotos_exped.create(req, res);
});

/* DELETE fotos_exped */
router.delete('/:id', verificarjwt, (req, res) => {
    fotos_exped.delete(req, res);
});

module.exports = router;