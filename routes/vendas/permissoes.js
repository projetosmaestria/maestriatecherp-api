var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var permissoes = require("../../controllers/vendas/permissoes");

/* Consulta as permissões de um colaborador */
router.get('/:id', verificarjwt, (req, res) => {
	permissoes.index(req, res);
});

/* Importa permissões a partir do grupo de usuário */
router.get('/importar/:id', verificarjwt, (req, res) => {
	permissoes.importar(req, res);
});

/* Concede permissões (POST) */
router.post('/', verificarjwt, (req, res) => {
	permissoes.create(req, res);
});

/* Revoga permissões por vendedor e opções (DELETE) */
router.delete('/:vendedor/:opcoes', verificarjwt, (req, res) => {
	permissoes.delete(req, res);
});

/* Revoga permissões por ID ou parâmetros adicionais (DELETE) */
router.delete('/:id?', verificarjwt, (req, res) => {
	permissoes.delete(req, res);
});

module.exports = router;