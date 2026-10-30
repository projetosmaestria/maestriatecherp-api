var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var analise = require("../../controllers/compra/analise_pedidos_compra");

/* GET Análise de pedidos de compra */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Análise de pedidos de compra (CRM e BI): totais com o mesmo período um mês antes, evolução de 12 meses, valor por forma de pagamento, fornecedor, comprador e situação, produtos mais comprados e a lista de pedidos (até 3.000). Data da compra = data do pedido (sem ela, a de cadastro). Por padrão situações AI, AP, FP, FI e BM. Exige 027.01; empresas liberadas para quem não é supervisor.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['fornecedor'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['comprador'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['forma'] = { in: 'query', type: 'integer', description: 'Forma de pagamento (0 = sem)' } */
        /* #swagger.parameters['situacoes'] = { in: 'query', type: 'string', description: 'Lista separada por vírgula: EA, AI, AP, FP, FI, BM, RE, CA' } */
    analise.painel(req, res);
});

module.exports = router;
