var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var analise = require("../../controllers/financeiro/analise_contas_pagar");

/* GET Análise do contas a pagar */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Análise do contas a pagar (CRM e BI): pelo vencimento no período, valor a pagar, pago (e em dia), a vencer, vencido, provisão, juros e descontos com o mesmo período um mês antes; 12 meses; posição de hoje por faixa de atraso, próximas 8 semanas e maiores fornecedores em aberto; a pagar por plano financeiro, centro de custo, forma e tipo de pagamento. Mesmas regras de acesso de Contas a pagar (115.01; sem 115.23 só os aprovados; empresas liberadas; lista de fornecedores do colaborador).` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    analise.painel(req, res);
});

module.exports = router;
