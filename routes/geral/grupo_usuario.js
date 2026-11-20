var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grupo_usuario = require("../../controllers/geral/grupo_usuario");

/* GET grupos de usu�rio */
router.get('/', verificarjwt, (req, res) => {
	grupo_usuario.index(req, res);
});

/* GET catálogo do filtro avançado da listagem (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => grupo_usuario.filtros(req, res));

/* PUT permissões de acesso do grupo (407.06), com a opção de atualizar os colaboradores do grupo */
router.put('/:id/permissoes', verificarjwt, (req, res) => grupo_usuario.permissoes(req, res));

/* GET grupo de usu�rio */
router.get('/:id', verificarjwt, (req, res) => {
	grupo_usuario.read(req, res);
});

/* PUT grupo de usu�rio */
router.put('/:id', verificarjwt, (req, res) => {
	grupo_usuario.update(req, res);
});

/* POST grupo de usu�rio */
router.post('/', verificarjwt, (req, res) => {
	grupo_usuario.create(req, res);
});

/* DELETE grupo de usu�rio */
router.delete('/:id', verificarjwt, async (req, res) => {
	grupo_usuario.delete(req, res);
});

module.exports = router;
