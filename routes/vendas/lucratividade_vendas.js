var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var lucratividade = require("../../controllers/vendas/lucratividade_vendas");

/* GET Opções dos filtros (vendedores do escopo, marcas e grupos) */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendedores que o usuário pode consultar (pelo escopo das permissões 394), marcas e grupos de produto para os filtros da Lucratividade de pedidos.` */
    lucratividade.opcoes(req, res);
});

/* GET Prévia de uma nota (painel lateral da tela) */
router.get('/nota/:codigo', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Prévia da nota na Lucratividade de pedidos: cabeçalho (nota, série, data, cliente, vendedores, empresa, transação, pedido, canal, devolução), o cálculo com os mesmos números da linha da visão Notas (bruto, desconto, líquido, frete, comissões e tarifas do marketplace, custo médio, lucro antes e depois do marketplace, % lucro) e os itens como na visão Itens. Pedido de marketplace: resumo das fontes e totais do demonstrativo do pedido (pode_demonstrativo indica 696.01). Mesmas permissões (394.01 e 394.04), escopo e filiais da listagem; 404 fora deles ou fora do mês atual sem 394.05.` */
        /* #swagger.parameters['codigo'] = { in: 'path', type: 'integer', description: 'Código interno da nota (cad_nf.CODIGO)' } */
        /* #swagger.parameters['escopo'] = { in: 'query', type: 'string', description: 'minhas | departamento | todos' } */
    lucratividade.nota(req, res);
});

/* GET Lucratividade dos itens das notas de venda */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lucratividade (CRM e BI): itens de produto das notas não canceladas de transações com Gerar BI, com valor bruto, desconto, líquido, custo médio, lucro, % lucro e frete rateado. Exige 394.01 e 394.04; escopo por 394.02/394.03; sem 394.05 o período é o mês atual. Devolve data, total e resumo (somas das linhas filtradas).` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['escopo'] = { in: 'query', type: 'string', description: 'minhas | departamento | todos' } */
        /* #swagger.parameters['visao'] = { in: 'query', type: 'string', description: 'itens | notas | produtos | marcas | grupos | vendedores | clientes' } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['marca'] = { in: 'query', type: 'integer', description: '0 = sem marca' } */
        /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: '0 = sem grupo' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['produto'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['nota'] = { in: 'query', type: 'integer', description: 'Código interno da nota (cad_nf.CODIGO)' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Produto, cliente, vendedor, marca, grupo, número da nota ou código do produto' } */
        /* #swagger.parameters['margem_abaixo'] = { in: 'query', type: 'number', description: 'Só linhas com % lucro abaixo deste valor' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500; -1 = exportação (até 50.000)' } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['direcao'] = { in: 'query', type: 'string', description: 'asc | desc' } */
    lucratividade.listar(req, res);
});

module.exports = router;
