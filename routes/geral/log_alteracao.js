var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var logAlteracao = require("../../controllers/geral/log_alteracao");

/* GET opções dos filtros da tela Log de usuário (cadastros e usuários com registros) */
router.get('/filtros', verificarjwt, (req, res) => {
	logAlteracao.filtros(req, res);
});

/* GET histórico de um registro (?tabela=&registro_id=) ou, sem registro, todas as alterações com filtros (065.01) */
router.get('/', verificarjwt, (req, res) => {
	logAlteracao.index(req, res);
});

module.exports = router;
