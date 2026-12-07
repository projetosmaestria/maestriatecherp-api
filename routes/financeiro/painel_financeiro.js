var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var painel = require("../../controllers/financeiro/painel_financeiro");

/* GET Dashboard Financeiro */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Dashboard Financeiro (720): saldo conciliado das contas (anterior, entradas, saídas e final, o mesmo cálculo de Contas movimento), recebido e pago no período (Fluxo de caixa realizado), a receber e a pagar de hoje até a data final com os vencidos (Fluxo de caixa previsto), série por dia, listas e planos financeiros. Sem cálculo próprio: usa os serviços do Fluxo de caixa e do saldo das contas.<br><br>
            Filtros: <code>data_inicial</code>, <code>data_final</code> (padrão: o mês atual), <code>filial</code>, <code>projeto</code>, <code>tipo_conta</code> (<code>B</code> bancárias, padrão; vazio: bancárias e financeiras), <code>limite</code> (registros das listas, padrão 100) e <code>completo=S</code> (todas, para exportar).<br><br>
            Exige 720.01; empresas e contas liberadas ao usuário.<br><br><b>Exemplo</b>: <code>GET /painel_financeiro?data_inicial=2026-12-01&data_final=2026-12-31&filial=1</code>` */
    painel.consultar(req, res);
});

module.exports = router;
