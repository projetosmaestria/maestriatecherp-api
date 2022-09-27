var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grupo_usuario = require("../../controllers/geral/grupo_usuario");

/* GET grupos de usuário */
router.get('/', verificarjwt, (req, res) => {
	grupo_usuario.index(req, res);
});

/* GET grupo de usuário */
router.get('/:id', verificarjwt, (req, res) => {
	grupo_usuario.read(req, res);
});

/* PUT grupo de usuário */
router.put('/:id', verificarjwt, (req, res) => {
	grupo_usuario.update(req, res);
});

/* POST grupo de usuário */
router.post('/', verificarjwt, (req, res) => {
	grupo_usuario.create(req, res);
});

/* DELETE grupo de usuário */
router.delete('/:id', verificarjwt, async (req, res) => {
	grupo_usuario.delete(req, res);
});

module.exports = router;
