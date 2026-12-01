var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var matriz = require("../../controllers/vendas/status_ordem_servico");

/* GET parametrização de status da ordem de serviço */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Matriz de transições de status da ordem de serviço: os status (com cor e situação) e, para cada um, os próximos status liberados. No desktop, a troca fora da matriz exige a permissão 395.05. Exige a permissão 488.01.` */
    matriz.read(req, res);
});

/* PUT parametrização de status da ordem de serviço */
router.put('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Grava a matriz inteira numa transação. Envie a assinatura recebida no GET: se outra pessoa gravou no meio, responde 409 e nada é gravado. Exige a permissão 488.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { assinatura: '3f2a9c01b4d5e6f7', transicoes: { '27': [4, 7, 6], '4': [6, 10] } } } */
    matriz.update(req, res);
});

module.exports = router;
