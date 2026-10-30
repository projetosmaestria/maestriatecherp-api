var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var fluxo = require("../../controllers/financeiro/fluxo_caixa_realizado");

/* GET Fluxo de caixa realizado */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Fluxo de caixa realizado (CRM e BI): recebido e pago pela regra da view fluxo_caixa_realizado do desktop (títulos recebidos e pagos, cartões e cheques), por dia, semana ou mês, com o saldo conciliado das contas (mv_conta) e os planos financeiros que mais receberam e pagaram. Exige 150.01; empresas liberadas para quem não é supervisor.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['contas'] = { in: 'query', type: 'string', description: 'Contas (códigos separados por vírgula) para os saldos' } */
        /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'dia | semana | mes (padrão pelo tamanho do período)' } */
    fluxo.painel(req, res);
});

module.exports = router;
