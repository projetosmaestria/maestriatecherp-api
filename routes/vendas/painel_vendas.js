var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var painel = require("../../controllers/vendas/painel_vendas");

/* GET Painel da tela inicial de Vendas */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Indicadores da tela inicial de Vendas: faturado (notas não canceladas de transações com Gerar BI), notas, ticket médio, lucro e margem pelo custo médio (394.04), clientes novos e recorrentes, % recompra, conversão de orçamentos, orçamentos em aberto, evolução mensal e diária, últimos 7 dias, rankings por marca e por grupo/subgrupo e as pendências do dia. Cada indicador vem com o valor do mesmo período do mês anterior e do ano anterior; evolução por dia, mês e ano e faturamento mês a mês × ano anterior. base=produtos: faturamento, notas, ticket, clientes e lucro só pelos itens de produto das notas (valor do item menos o desconto, sem serviços, frete e impostos). Escopo pelas permissões 394.02 (vendedores do departamento) e 394.03 (todos); sem 394.05 o período é o mês atual. Resultado em memória por 3 minutos (atualizar=1 refaz).` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', example: '2026-10-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', example: '2026-10-30' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Uma empresa; vazio = todas as liberadas.' } */
        /* #swagger.parameters['escopo'] = { in: 'query', type: 'string', description: 'minhas | departamento | todos (limitado pelas permissões).' } */
        /* #swagger.parameters['base'] = { in: 'query', type: 'string', description: 'tudo (padrão: total das notas) | produtos (só os itens de produto).' } */
    painel.painel(req, res);
});

module.exports = router;
