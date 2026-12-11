var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var regioes = require("../../controllers/vendas/regioes_vendas");

/* GET Vendedores do escopo para o filtro */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendedores que o usuário pode consultar (pelo escopo das permissões 394) para o filtro de Vendas por região.` */
    regioes.opcoes(req, res);
});

/* GET Vendas por região (estado, cidade e bairro) */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendas por região (CRM e BI): faturamento, notas, ticket médio e clientes das notas não canceladas de transações com Gerar BI por estado e cidade do cliente (com a coordenada do município para o mapa) e, com "cidade", por bairro; cada linha com o mesmo período do mês anterior e a variação. Margem de lucro só com 394.04. Exige 394.01; escopo por 394.02/394.03; sem 394.05 o período é o mês atual.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['escopo'] = { in: 'query', type: 'string', description: 'minhas | departamento | todos' } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['uf'] = { in: 'query', type: 'string', description: 'Limita cidades e bairros a um estado' } */
        /* #swagger.parameters['cidade'] = { in: 'query', type: 'string', description: 'Código IBGE da cidade (ou &quot;UF|NOME&quot; sem código) para os bairros' } */
        /* #swagger.parameters['base'] = { in: 'query', type: 'string', description: 'tudo (padrão: total das notas) | produtos (itens de produto, valor menos desconto) | servicos (itens de serviço, valor menos desconto); margem com receita e custo da mesma base' } */
    regioes.painel(req, res);
});

module.exports = router;
