var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cliente = require("../../controllers/geral/cliente");

/* GET clientes */
router.get('/', verificarjwt, (req, res) => {
	cliente.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
	cliente.filtros(req, res);
});

/* GET resumo do cliente para o painel de prévia da listagem */
router.get('/:id/resumo', verificarjwt, (req, res) => {
	cliente.resumo(req, res);
});

/* GET todas as colunas do cliente (seção somente leitura da tela de clientes) */
router.get('/:id/informacoes', verificarjwt, (req, res) => {
	cliente.informacoes(req, res);
});

/* GET cliente */
router.get('/:id', verificarjwt, (req, res) => {
	cliente.read(req, res);
});

/* PUT cliente */
router.put('/:id', verificarjwt, (req, res) => {
	cliente.update(req, res);
});

/* POST cliente */
router.post('/', verificarjwt, (req, res) => {
	cliente.create(req, res);
});

/* DELETE cliente */
router.delete('/:id', verificarjwt, async (req, res) => {
	cliente.delete(req, res);
});

module.exports = router;
