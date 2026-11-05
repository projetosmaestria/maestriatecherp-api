var express = require('express');
var router = express.Router();
var verificarjwt = require("../middlewares/verificarjwt");
var auth = require("../controllers/auth");

router.post('/', async (req, res) => {
    auth.auth(req, res)
});

/* POST empresa: valida o CNPJ (login com várias empresas na mesma API) */
router.post('/empresa', (req, res) => {
	auth.empresa(req, res);
});

/* POST restrito: "Acesso restrito" sem CNPJ — confere o login na Xkey e lista as empresas para escolher (sem login) */
router.post('/restrito', (req, res) => {
	auth.restrito(req, res);
});

/* POST trocar_senha: troca obrigatória da senha vencida ou em branco, antes de entrar (sem login) */
router.post('/trocar_senha', (req, res) => {
	auth.trocarSenha(req, res);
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
