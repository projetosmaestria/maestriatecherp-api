var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dashboard_competence = require("../../controllers/financeiro/dashboard_competencia");

router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Auxiliares'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Dashboard de competência: agrupa, por plano financeiro, os lançamentos de contas a pagar (ct_pagar) e a receber (ct_receb) de um mês/ano de competência (ou, opcionalmente, pela data de pagamento), calculando o saldo (receitas − despesas) de cada plano de forma hierárquica (o saldo de um plano pai soma o dos seus filhos) e os totais gerais de receitas e despesas para os cards do dashboard.<br><br>
            Planos cujo nome contenha "cancelamento" ou "devoluç" são sempre tratados como despesa (saldo negativo), independentemente do valor apurado. Por padrão, apenas planos marcados como TOTAL_RESULT = 'S' entram no cálculo; use todos_planos=S para considerar todos os planos do tipo T/O.<br><br>
            <b>Exemplo</b>: <code>GET /dashboard_competence?mes=07&ano=2026&filial=1</code>` */

        /* #swagger.parameters['mes'] = { in: 'query', type: 'string', required: true, description: 'Mês de competência (1 a 12, com ou sem zero à esquerda). Obrigatório.', example: '07' } */
        /* #swagger.parameters['ano'] = { in: 'query', type: 'string', required: true, description: 'Ano de competência (AAAA). Obrigatório.', example: '2026' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial. Quando informado, restringe os lançamentos de contas a pagar/receber a essa filial.', example: 1 } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Código do projeto (id_projeto). Quando informado, restringe os lançamentos a esse projeto.', example: 3 } */
        /* #swagger.parameters['centro_custo'] = { in: 'query', type: 'string', description: 'Código(s) do centro de custo (separados por vírgula para múltiplos).', example: '1,2' } */
        /* #swagger.parameters['todos_planos'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para incluir todos os planos financeiros do tipo T/O, e não apenas os marcados como TOTAL_RESULT = S.', example: 'S' } */
        /* #swagger.parameters['competencia_pagamento'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para filtrar pela data de pagamento (DATA_PGTO) dentro do mês/ano informado, em vez de filtrar pelo campo COMPETENCIA do título.', example: 'S' } */
    dashboard_competence.index(req, res);
});

module.exports = router;
