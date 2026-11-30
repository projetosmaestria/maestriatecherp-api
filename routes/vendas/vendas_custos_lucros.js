var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var relatorio = require("../../controllers/vendas/vendas_custos_lucros");

/* GET Agrupamentos e empresas liberadas */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendas, custos e lucros: agrupamentos disponíveis ("Agrupar por") e empresas liberadas ao usuário. Exige 321.01.` */
    relatorio.opcoes(req, res);
});

/* GET Catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendas, custos e lucros: campos do filtro avançado (produto, cliente, venda e valores do item) com as opções das listas e os filtros prontos. Exige 321.01.` */
    relatorio.filtros(req, res);
});

/* GET Relatório agrupado */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Vendas, custos e lucros (relatório 321 do desktop): itens de produto das notas não canceladas do período, agrupados (produto, marca, grupo, cliente, vendedor, mês...), com faturamento líquido, custo (médio ou último), lucro, % de lucro, lucro esperado pelo preço de tabela, impostos, comissão, margem de contribuição e curva ABC. Devoluções de venda com o sinal trocado. Exige 321.01; só as empresas liberadas ao usuário.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Período de até dois anos' } */
        /* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'saida (padrão, data de saída/entrada) | emissao' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'Chave de GET /vendas_custos_lucros/opcoes (padrão produto)' } */
        /* #swagger.parameters['custo'] = { in: 'query', type: 'string', description: 'medio (padrão) | ultimo' } */
        /* #swagger.parameters['transacoes'] = { in: 'query', type: 'string', description: 'bi (padrão: com Gerar BI e devoluções de venda) | todas (todas as de venda e devoluções)' } */
        /* #swagger.parameters['somar_frete'] = { in: 'query', type: 'string', description: 'S soma o frete ao faturamento (padrão N)' } */
        /* #swagger.parameters['abc_base'] = { in: 'query', type: 'string', description: 'liquido (padrão) | lucro | quantidade' } */
        /* #swagger.parameters['abc_a'] = { in: 'query', type: 'number', description: '% acumulado da classe A (padrão 80)' } */
        /* #swagger.parameters['abc_b'] = { in: 'query', type: 'number', description: '% acumulado da classe B (padrão 15)' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON); 422 se inválido' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (GET /grid_preferencia/vendas_custos_lucros)' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca no nome e no código das linhas' } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['direcao'] = { in: 'query', type: 'string', description: 'asc | desc' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500; -1 = exportação (até 50.000)' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a quantidade de linhas' } */
    relatorio.listar(req, res);
});

module.exports = router;
