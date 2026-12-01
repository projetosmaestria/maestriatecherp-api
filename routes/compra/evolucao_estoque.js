var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var evolucao = require("../../controllers/compra/evolucao_estoque");

/* GET Marcas e grupos para os filtros */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Marcas e grupos para os filtros da Evolução do estoque e se o usuário vê custos (009.11).` */
    evolucao.opcoes(req, res);
});

/* GET Evolução do estoque (12 meses) */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Compras'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Evolução do estoque (CRM e BI): saldo no fim de cada um dos 12 meses até o mês escolhido (estoque atual do setor menos os movimentos posteriores), com valor pelo custo médio e pelo último custo gravados nos movimentos (009.11), e a distribuição no mês escolhido por marca, fornecedor, setor e grupo, mais os 50 produtos de maior valor. Exige 051.01; setores restritos aos vinculados ao usuário.` */
        /* #swagger.parameters['ano'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', description: '1 a 12; padrão o mês atual' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['setor'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['marca'] = { in: 'query', type: 'integer', description: '0 = sem marca' } */
        /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer', description: '0 = sem grupo' } */
        /* #swagger.parameters['fornecedor'] = { in: 'query', type: 'integer', description: 'Último fornecedor do produto (0 = sem)' } */
    evolucao.painel(req, res);
});

module.exports = router;
