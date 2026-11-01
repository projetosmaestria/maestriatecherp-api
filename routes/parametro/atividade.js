var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var atividade = require("../../controllers/parametro/atividade");

/* GET atividades (listagem e modais de busca, sem bloqueio de permissão) */
router.get('/', verificarjwt, (req, res) => {
	atividade.index(req, res);
});

/* GET catálogo do filtro avançado da listagem */
router.get('/filtros', verificarjwt, (req, res) => {
	atividade.filtros(req, res);
});

/* GET atividade */
router.get('/:id', verificarjwt, (req, res) => {
	atividade.read(req, res);
});

/* POST atividade */
router.post('/', verificarjwt, (req, res) => {
	atividade.create(req, res);
});

/* PUT atividade */
router.put('/:id', verificarjwt, (req, res) => {
	atividade.update(req, res);
});

/* DELETE atividade(s): códigos separados por vírgula */
router.delete('/:id', verificarjwt, (req, res) => {
	atividade.delete(req, res);
});

module.exports = router;
