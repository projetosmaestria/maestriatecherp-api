var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grades = require("../../controllers/vendas/grades_vendas");

/* GET Segmentação de grade (Pareto / curva ABC por grade do produto) */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Segmentação de grade (CRM e BI): valor líquido dos itens das notas não canceladas de transações com Gerar BI agrupado pela grade do produto (produto sem grade entra como ele mesmo, ou fica de fora com somente_grades=S), ranking com % do total, % acumulado, classe ABC e a posição no mesmo período do ano anterior, faturamento dos 12 meses até o fim do período com a média e os 10 clientes que mais compraram. Com "grade" (G<código> ou P<produto>), os gráficos ficam só dela e vêm as variações mais vendidas. Exige 394.01; escopo por 394.02/394.03; sem 394.05 o período é o mês atual. Os filtros (vendedores, marcas e grupos) vêm de GET /produtos_vendas/opcoes.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['escopo'] = { in: 'query', type: 'string', description: 'minhas | departamento | todos' } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['marca'] = { in: 'query', type: 'integer', description: '0 = sem marca' } */
        /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: '0 = sem grupo' } */
        /* #swagger.parameters['pareto'] = { in: 'query', type: 'integer', description: 'Percentual do faturamento da classe A (padrão 80)' } */
        /* #swagger.parameters['somente_grades'] = { in: 'query', type: 'string', description: 'S = só produtos com grade' } */
        /* #swagger.parameters['grade'] = { in: 'query', type: 'string', description: 'G<grade> ou P<produto sem grade> para os gráficos e o quadro' } */
    grades.painel(req, res);
});

module.exports = router;
