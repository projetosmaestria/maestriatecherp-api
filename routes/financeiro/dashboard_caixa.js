var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dashboard_caixa = require("../../controllers/financeiro/dashboard_caixa");

router.get('/anual', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Auxiliares'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Dashboard Caixa Anual: o extrato conciliado das contas movimento (mv_conta.CONCILIADO = 'S', pela data da conciliação) por plano financeiro e mês do ano. Crédito é entrada e débito é saída; transferências entram pelo plano do lançamento. Lançamento com rateio (mv_conta_rateio) é repartido pelos planos do rateio. Contas bancárias e financeiras (sem caixa e transição), das empresas e contas liberadas ao usuário.<br><br>
            Resposta: <code>{ success, data: { ano, meses: [{ mes, entradas, saidas, resultado }], totais, planos: [{ codigo, cod_contabil, nome, tipo, nivel, tem_filhos, entradas[12], saidas[12], saldo[12], total_entradas, total_saidas, total }] } }</code>. Cada plano soma os planos abaixo dele.<br><br>
            Exige a permissão 725.01 (Dashboard Caixa Anual).<br><br><b>Exemplo</b>: <code>GET /dashboard_caixa/anual?ano=2026&filial=1</code>` */

        /* #swagger.parameters['ano'] = { in: 'query', type: 'string', description: 'Ano (AAAA). Sem ele, o ano atual.', example: '2026' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da conta (precisa estar liberada; 403 se não estiver). Sem ela, as empresas liberadas.', example: 1 } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Projeto do lançamento ou da linha do rateio.', example: 3 } */
        /* #swagger.parameters['tipo_conta'] = { in: 'query', type: 'string', description: 'B (bancárias) ou F (financeiras). Sem ele, as duas.', example: 'B' } */
        /* #swagger.parameters['todos_planos'] = { in: 'query', type: 'string', description: 'S para listar também os planos ativos sem movimento.', example: 'S' } */
    dashboard_caixa.anual(req, res);
});

router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Auxiliares'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Dashboard Caixa: o extrato conciliado das contas movimento (mv_conta.CONCILIADO = 'S', pela data da conciliação) por plano financeiro no período. Crédito é entrada e débito é saída; transferências entram pelo plano do lançamento. Lançamento com rateio (mv_conta_rateio) é repartido pelos planos do rateio. Contas bancárias e financeiras (sem caixa e transição), das empresas e contas liberadas ao usuário. As entradas e saídas são as mesmas do quadro de contas do Dashboard Financeiro e da listagem de Contas movimento.<br><br>
            Resposta: <code>{ success, data: { data_inicial, data_final, totais: { entradas, saidas, resultado }, planos: [{ codigo, cod_contabil, nome, tipo, nivel, tem_filhos, entradas, saidas, saldo }], contas: [{ codigo, nome, saldo_anterior, entradas, saidas, saldo }], saldo_inicial, saldo_final } }</code>.<br><br>
            Exige a permissão 724.01 (Dashboard Caixa).<br><br><b>Exemplo</b>: <code>GET /dashboard_caixa?data_inicial=2026-07-01&data_final=2026-07-31&filial=1</code>` */

        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial da conciliação (AAAA-MM-DD). Sem ela, o primeiro dia do mês atual.', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final da conciliação (AAAA-MM-DD; período de até um ano). Sem ela, o último dia do mês atual.', example: '2026-07-31' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa da conta (precisa estar liberada; 403 se não estiver). Sem ela, as empresas liberadas.', example: 1 } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Projeto do lançamento ou da linha do rateio.', example: 3 } */
        /* #swagger.parameters['tipo_conta'] = { in: 'query', type: 'string', description: 'B (bancárias) ou F (financeiras). Sem ele, as duas.', example: 'B' } */
        /* #swagger.parameters['todos_planos'] = { in: 'query', type: 'string', description: 'S para listar também os planos ativos sem movimento.', example: 'S' } */
    dashboard_caixa.index(req, res);
});

module.exports = router;
