var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var analise = require("../../controllers/vendas/analise_servicos");

/* GET Opções dos filtros da análise de serviços */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendedores do escopo do usuário (permissões 394), serviços e grupos de serviço para os filtros da análise de serviços (CRM e BI).` */
    analise.opcoes(req, res);
});

/* GET Análise de serviços faturados (CRM e BI > Vendas e Faturamento > Serviços) */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Serviços faturados (itens de mvto_servicos das notas não canceladas de transações com Gerar BI; valor = total do item menos o desconto): faturamento, quantidade, notas, ticket médio, clientes atendidos, novos e recorrentes, lucro e margem pelo custo do serviço (394.04, quando há custo lançado), cada um comparado com o mesmo período do mês e do ano anterior; evolução por dia, mês e ano; faturamento mês a mês × ano anterior; ranking de serviços e grupos com o ano anterior; Pareto/curva ABC dos clientes com a posição no ano anterior; serviços recorrentes (mesmo serviço e cliente em 3 dos 6 meses até o fim do período). Exige 394.01; escopo por 394.02/394.03; sem 394.05 o período é o mês atual; só as empresas liberadas para o usuário.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['escopo'] = { in: 'query', type: 'string', description: 'minhas | departamento | todos' } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['servico'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: 'Grupo de serviço (cad_sgru)' } */
        /* #swagger.parameters['pareto'] = { in: 'query', type: 'integer', description: 'Percentual do faturamento da classe A (padrão 80)' } */
    analise.painel(req, res);
});

module.exports = router;
