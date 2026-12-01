var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var lancamento_conta_corrente = require('../../controllers/financeiro/lancamento_conta_corrente');

router.get('/saldo', verificarjwt, lancamento_conta_corrente.saldo);

module.exports = router;
