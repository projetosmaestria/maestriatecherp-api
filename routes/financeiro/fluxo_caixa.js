var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var fluxo = require("../../controllers/financeiro/fluxo_caixa");

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = 'Fluxo de caixa: empresas liberadas ao usuário (nome pelo parâmetro &quot;Nome das empresas nas listas&quot;) e a data de hoje. Exige 150.01.' */
    fluxo.opcoes(req, res);
});

/* GET detalhes de uma célula */
router.get('/detalhes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = 'Fluxo de caixa: registros de uma célula (coluna = receber | cheques_receb | cartoes | pedidos_venda | pagar | cheques_emit | pedidos_compra; data = AAAA-MM-DD ou atrasados = S), com os mesmos filtros do fluxo. Exige 150.01.' */
    fluxo.detalhes(req, res);
});

/* GET fluxo de caixa */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = 'Fluxo de caixa previsto ou realizado (TForm_FluxoCaixa do desktop): contas com saldo do sistema, conciliado e pendência, linha de atrasados, valores por dia, totais e saldo acumulado. Filtros: modo (previsto | realizado), data_inicial, data_final, filiais, contas, tipo_conta (B | F), contas_inativas, limite, saldo_inicial (nenhum | sistema | conciliado), atrasados, cartorio, caucao, perdido, pedidos, pedidos_sem_empresa, clientes_vencidos, centro_custo, projeto, atividade, conciliacao (todos | conciliados | nao_conciliados). Exige 150.01.' */
    fluxo.consultar(req, res);
});

module.exports = router;
