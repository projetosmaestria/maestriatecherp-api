var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var produtos = require("../../controllers/vendas/produtos_vendas");

/* GET Vendedores do escopo, marcas e grupos para os filtros */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendedores que o usuário pode consultar (pelo escopo das permissões 394), marcas e grupos para os filtros da Segmentação de produtos.` */
    produtos.opcoes(req, res);
});

/* GET Segmentação de produtos (Pareto / curva ABC) */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Segmentação de produtos (CRM e BI): valor líquido dos itens das notas não canceladas de transações com Gerar BI por produto, ranking com % do total, % acumulado e classe ABC (A até o percentual "pareto", B até 95%, C o resto), faturamento dos 12 meses até o fim do período com a média e os 10 clientes que mais compraram. Com "produto", os gráficos e os dados ficam só desse produto. Exige 394.01; escopo por 394.02/394.03; sem 394.05 o período é o mês atual.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['escopo'] = { in: 'query', type: 'string', description: 'minhas | departamento | todos' } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['marca'] = { in: 'query', type: 'integer', description: '0 = sem marca' } */
        /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: '0 = sem grupo' } */
        /* #swagger.parameters['pareto'] = { in: 'query', type: 'integer', description: 'Percentual do faturamento da classe A (padrão 80)' } */
        /* #swagger.parameters['produto'] = { in: 'query', type: 'integer', description: 'Produto para os gráficos e o quadro do produto' } */
    produtos.painel(req, res);
});

module.exports = router;
