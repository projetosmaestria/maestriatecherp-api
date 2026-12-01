var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dashboard_competence = require("../../controllers/financeiro/dashboard_caixa");

router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Auxiliares'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Dashboard de caixa: agrupa, por plano financeiro, os lançamentos já conciliados (mv_conta.CONCILIADO = 'S') de contas a pagar e a receber dentro de um intervalo de datas de conciliação, calculando o saldo (receitas − despesas) de cada plano de forma hierárquica (o saldo de um plano pai soma o dos seus filhos quando o próprio pai não tem movimento direto) e os totais gerais de receitas e despesas para os cards do dashboard.<br><br>
            Planos cujo nome contenha "cancelamento" ou "devoluç" são sempre tratados como despesa (saldo negativo), independentemente do valor apurado. Por padrão, apenas planos marcados como TOTAL_RESULT = 'S' entram no cálculo; use todos_planos=S para considerar todos os planos do tipo T/O.<br><br>
            <b>Exemplo</b>: <code>GET /dashboard_caixa?data_inicial=2026-07-01&data_final=2026-07-31&filial=1</code>` */

        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', required: true, description: 'Data inicial (AAAA-MM-DD) do intervalo de conciliação (mv_conta.DATA_CONCILIACAO). Obrigatório.', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', required: true, description: 'Data final (AAAA-MM-DD) do intervalo de conciliação (mv_conta.DATA_CONCILIACAO). Obrigatório.', example: '2026-07-31' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial. Quando informado, restringe os lançamentos de contas a pagar/receber a essa filial.', example: 1 } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Código do projeto (id_projeto). Quando informado, restringe os lançamentos a esse projeto.', example: 3 } */
        /* #swagger.parameters['todos_planos'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para incluir todos os planos financeiros do tipo T/O, e não apenas os marcados como TOTAL_RESULT = S.', example: 'S' } */
    dashboard_competence.index(req, res);
});

module.exports = router;