var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var pagIniUsuario = require("../../controllers/geral/pag_ini_usuario");

router.get('/', verificarjwt, (req, res) => {
	pagIniUsuario.index(req, res);
});

module.exports = router;
