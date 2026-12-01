var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var notificacao = require("../../controllers/geral/notificacao");

/* Notificações do usuário logado (sino da barra superior do SAX Web) */
router.get('/', verificarjwt, (req, res) => notificacao.index(req, res));
router.put('/lidas', verificarjwt, (req, res) => notificacao.todasLidas(req, res));
router.get('/:id', verificarjwt, (req, res) => notificacao.read(req, res));
router.post('/', verificarjwt, (req, res) => notificacao.create(req, res));
router.put('/:id/lida', verificarjwt, (req, res) => notificacao.lida(req, res));
router.put('/:id', verificarjwt, (req, res) => notificacao.update(req, res));

module.exports = router;
