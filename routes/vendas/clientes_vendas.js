var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var clientes = require("../../controllers/vendas/clientes_vendas");

/* GET Vendedores do escopo para o filtro */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendedores que o usuário pode consultar (pelo escopo das permissões 394) para o filtro da Segmentação de clientes.` */
    clientes.opcoes(req, res);
});

/* GET Segmentação de clientes (Pareto / curva ABC) */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Segmentação de clientes (CRM e BI): faturamento por cliente das notas não canceladas de transações com Gerar BI, ranking com % do total, % acumulado e classe ABC (A até o percentual "pareto", B até 95%, C o resto), faturamento dos 12 meses até o fim do período com a média e os 10 produtos mais vendidos. Com "cliente", os gráficos e os dados ficam só desse cliente. Exige 394.01; escopo por 394.02/394.03; sem 394.05 o período é o mês atual.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['escopo'] = { in: 'query', type: 'string', description: 'minhas | departamento | todos' } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['pareto'] = { in: 'query', type: 'integer', description: 'Percentual do faturamento da classe A (padrão 80)' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'integer', description: 'Cliente para os gráficos e o quadro do cliente' } */
    clientes.painel(req, res);
});

module.exports = router;
