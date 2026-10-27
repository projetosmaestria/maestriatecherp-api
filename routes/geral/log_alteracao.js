var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var logAlteracao = require("../../controllers/geral/log_alteracao");

/* GET histórico de alterações de um registro: ?tabela=cad_forn&registro_id=123 */
router.get('/', verificarjwt, (req, res) => {
	logAlteracao.index(req, res);
});

module.exports = router;
