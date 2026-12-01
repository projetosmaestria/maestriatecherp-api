var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var analise = require("../../controllers/financeiro/analise_contas_receber");

/* GET Análise do contas a receber */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Análise do contas a receber (CRM e BI): pelo vencimento no período, valor a receber, recebido (e em dia), a vencer, vencido, provisão e inadimplência com o mesmo período um mês antes; 12 meses; posição de hoje por faixa de atraso e maiores devedores; a receber por plano financeiro, forma de pagamento e tipo de recebimento. Mesmas regras de acesso de Contas a receber (102.01, 102.14, 142.04).` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    analise.painel(req, res);
});

module.exports = router;
