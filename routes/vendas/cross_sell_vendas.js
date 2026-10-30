var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var crossSell = require("../../controllers/vendas/cross_sell_vendas");

/* GET Vendedores do escopo para o filtro */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendedores que o usuário pode consultar (pelo escopo das permissões 394) para o filtro do Cross-sell.` */
    crossSell.opcoes(req, res);
});

/* GET Análise de cross-sell (cesta de compras) */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cross-sell (CRM e BI): para um grupo, marca ou produto, as vendas (notas não canceladas de transações com Gerar BI) que o têm, os grupos ou marcas que aparecem junto (quantidade, % das vendas com o item e força da associação/lift) e os 20 produtos mais comprados junto. Sem "item", analisa o mais vendido do tipo. Exige 394.01; escopo por 394.02/394.03; sem 394.05 o período é o mês atual.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['escopo'] = { in: 'query', type: 'string', description: 'minhas | departamento | todos' } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'grupo | marca | produto (o que analisar)' } */
        /* #swagger.parameters['item'] = { in: 'query', type: 'integer', description: 'Código do grupo, marca ou produto analisado' } */
        /* #swagger.parameters['dimensao'] = { in: 'query', type: 'string', description: 'grupo | marca (como agrupar o que vai junto)' } */
    crossSell.painel(req, res);
});

module.exports = router;
