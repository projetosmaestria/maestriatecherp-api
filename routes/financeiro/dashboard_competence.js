var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dashboard_competence = require("../../controllers/financeiro/dashboard_competencia");

router.get('/anual', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Auxiliares'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Dashboard de competência anual: o mesmo cálculo de <code>GET /dashboard_competence</code> para vários meses de um ano em uma só requisição (uma consulta somada por mês e plano em contas a pagar e outra em contas a receber). Use no lugar de uma requisição por mês.<br><br>
            Resposta: <code>{ success, data: { ano, meses: [{ mes, competencia, planos, totalReceitas, totalDespesas }] } }</code>, um item por mês pedido, na ordem.<br><br>
            Exige a permissão 723.01 (Competências anuais) ou 149.01 (DRE).<br><br><b>Exemplo</b>: <code>GET /dashboard_competence/anual?ano=2026&meses=01,02,03&filial=1</code>` */

        /* #swagger.parameters['ano'] = { in: 'query', type: 'string', required: true, description: 'Ano (AAAA). Obrigatório.', example: '2026' } */
        /* #swagger.parameters['meses'] = { in: 'query', type: 'string', description: 'Meses do ano (1 a 12) separados por vírgula. Sem ele, os 12 meses.', example: '01,02,03' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial (precisa estar liberada para o usuário). Sem ela, só as empresas liberadas.', example: 1 } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Código do projeto (id_projeto).', example: 3 } */
        /* #swagger.parameters['centro_custo'] = { in: 'query', type: 'string', description: 'Código(s) do centro de custo (separados por vírgula para múltiplos).', example: '1,2' } */
        /* #swagger.parameters['todos_planos'] = { in: 'query', type: 'string', description: 'S para incluir todos os planos financeiros do tipo T/O, e não apenas os marcados como TOTAL_RESULT = S.', example: 'S' } */
        /* #swagger.parameters['competencia_pagamento'] = { in: 'query', type: 'string', description: 'S para o regime de caixa: agrupa pela data de pagamento (DATA_PGTO) e soma o valor pago (VALOR_PAGO).', example: 'S' } */
    dashboard_competence.anual(req, res);
});

router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Auxiliares'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Dashboard de competência: agrupa, por plano financeiro, os lançamentos de contas a pagar (ct_pagar) e a receber (ct_receb) de um mês/ano de competência (ou, opcionalmente, pela data de pagamento), calculando o saldo (receitas − despesas) de cada plano de forma hierárquica (o saldo de um plano pai soma o dos seus filhos) e os totais gerais de receitas e despesas para os cards do dashboard.<br><br>
            Planos cujo nome contenha "cancelamento" ou "devoluç" são sempre tratados como despesa (saldo negativo), independentemente do valor apurado. Por padrão, apenas planos marcados como TOTAL_RESULT = 'S' entram no cálculo; use todos_planos=S para considerar todos os planos do tipo T/O.<br><br>
            Exige a permissão 722.01 (Dashboard Competência) ou 149.01 (DRE).<br><br><b>Exemplo</b>: <code>GET /dashboard_competence?mes=07&ano=2026&filial=1</code>` */

        /* #swagger.parameters['mes'] = { in: 'query', type: 'string', required: true, description: 'Mês de competência (1 a 12, com ou sem zero à esquerda). Obrigatório.', example: '07' } */
        /* #swagger.parameters['ano'] = { in: 'query', type: 'string', required: true, description: 'Ano de competência (AAAA). Obrigatório.', example: '2026' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial (precisa estar liberada para o usuário; 403 se não estiver). Sem ela, só as empresas liberadas em Colaboradores > Liberação de filial.', example: 1 } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Código do projeto (id_projeto). Quando informado, restringe os lançamentos a esse projeto.', example: 3 } */
        /* #swagger.parameters['centro_custo'] = { in: 'query', type: 'string', description: 'Código(s) do centro de custo (separados por vírgula para múltiplos).', example: '1,2' } */
        /* #swagger.parameters['todos_planos'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para incluir todos os planos financeiros do tipo T/O, e não apenas os marcados como TOTAL_RESULT = S.', example: 'S' } */
        /* #swagger.parameters['competencia_pagamento'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para o regime de caixa: filtra pela data de pagamento (DATA_PGTO) dentro do mês/ano e soma o valor pago (VALOR_PAGO, com juros e descontos), em vez do campo COMPETENCIA e do valor do título.', example: 'S' } */
    dashboard_competence.index(req, res);
});

module.exports = router;
