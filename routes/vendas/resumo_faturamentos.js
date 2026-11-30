var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var relatorio = require("../../controllers/vendas/resumo_faturamentos");

/* GET Agrupamentos, empresas liberadas e listas da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Resumo de faturamentos: agrupamentos ("Agrupar por"), empresas liberadas ao usuário, transações (com tipo, entrada/saída, Gerar BI e séries), séries, centros de custo, formas de pagamento, grupos de produto, tipos de transação e situações da NF-e. Exige 342.01.` */
    relatorio.opcoes(req, res);
});

/* GET Catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Resumo de faturamentos: campos do filtro avançado (cliente/fornecedor, faturamento, pagamento e valores da nota) com as opções das listas e os filtros prontos. Exige 342.01.` */
    relatorio.filtros(req, res);
});

/* GET Relatório agrupado */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Resumo de faturamentos (relatório 342 do desktop): notas do período (data de saída/entrada) agrupadas (cliente/fornecedor, vendedor, transação, forma de pagamento, à vista/a prazo, mês, produto...), com produtos, serviços, descontos, total com desconto, IPI, ICMS ST, frete, seguro, outras despesas, valor da nota, saídas e entradas. Entradas subtraem (só entradas = positivo). Exige 342.01; só as empresas liberadas ao usuário.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Período de até dois anos' } */
        /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'Chave de GET /resumo_faturamentos/opcoes (padrão vendedor)' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['tipo_transacao'] = { in: 'query', type: 'string', description: 'V, D, C, T, O, L, H ou P' } */
        /* #swagger.parameters['ent_sai'] = { in: 'query', type: 'string', description: 'E | S' } */
        /* #swagger.parameters['transacoes'] = { in: 'query', type: 'string', description: 'Lista empresa/código separada por vírgula (ex.: 1/10,1/12)' } */
        /* #swagger.parameters['series'] = { in: 'query', type: 'string', description: 'Códigos separados por vírgula' } */
        /* #swagger.parameters['centros'] = { in: 'query', type: 'string', description: 'Códigos separados por vírgula (0 = sem centro de custo)' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['fornecedor'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['forma_pagamento'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['vendedor'] = { in: 'query', type: 'integer', description: 'Em qualquer posição da nota' } */
        /* #swagger.parameters['pessoa'] = { in: 'query', type: 'string', description: 'F | J' } */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'normais (padrão) | canceladas' } */
        /* #swagger.parameters['nfe'] = { in: 'query', type: 'string', description: 'Situações da NF-e/NFS-e: A, N, D, R (padrão todas)' } */
        /* #swagger.parameters['produto'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['grupo'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['so_bi'] = { in: 'query', type: 'string', description: 'S = só transações com Gerar BI' } */
        /* #swagger.parameters['com_sem_estoque'] = { in: 'query', type: 'string', description: 'S = soma a quantidade dos itens que não movimentam estoque' } */
        /* #swagger.parameters['primeiros'] = { in: 'query', type: 'integer', description: 'Mostra só as N primeiras linhas (o total geral é de todas)' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON); 422 se inválido' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas da grid (GET /grid_preferencia/resumo_faturamentos)' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca no nome e no código das linhas' } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['direcao'] = { in: 'query', type: 'string', description: 'asc | desc' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500; -1 = exportação (até 50.000)' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a quantidade de linhas' } */
    relatorio.listar(req, res);
});

module.exports = router;
