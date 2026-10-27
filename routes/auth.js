var express = require('express');
var router = express.Router();
var verificarjwt = require("../middlewares/verificarjwt");
var auth = require("../controllers/auth");

router.post('/', async (req, res) => {
    auth.auth(req, res)
});

/* GET permisoes */
router.get('/', verificarjwt, (req, res) => {
	auth.permisoes(req, res);
});

/* GET acesso: permissões atuais + supervisor (o SAX Web consulta a cada página, sem depender do login) */
router.get('/acesso', verificarjwt, (req, res) => {
	auth.acesso(req, res);
});

/* GET modulos */
router.get('/modulos', verificarjwt, (req, res) => {
	auth.modulos(req, res);
});

/* GET itens */
router.get('/itens/:modulo', verificarjwt, (req, res) => {
	auth.itens(req, res);
});

/* POST alterar senha */
router.post('/alt_senha', verificarjwt, (req, res) => {
	auth.altSenha(req, res);
});

module.exports = router;
