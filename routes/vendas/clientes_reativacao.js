var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var reativacao = require("../../controllers/vendas/clientes_reativacao");

/* GET Listas dos filtros e parâmetros da Reativação de clientes */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Empresas liberadas, vendedores da carteira (sem 001.18 o vendedor vê só os próprios clientes), redes/grupos, segmentos (atividade, atividade/CNAE, mídia e campanha do CRM), faixas de dias e os dias de risco/inativo da empresa. Exige 394.01.` */
    reativacao.opcoes(req, res);
});

/* GET Clientes para reativar (lista paginada) */
router.get('/lista', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Clientes para reativar com última compra, dias sem comprar, quantidade de notas, valor nos 12 meses antes da última compra e ticket médio (valores só com 394.04; datas de clientes de outros vendedores só com 477.02). Mesmos filtros do painel mais faixa ('' = em risco e inativos, 0_30, 31_90, 91_180, 181_365, 365, nunca, todos) e valor_minimo. offset, limit (-1 = todos), ordem ([{campo, ordem}]: valor, dias, ultima, notas, cliente, vendedor, cidade, ticket) e somente_total=1.` */
    reativacao.lista(req, res);
});

/* GET Reativação de clientes (painel) */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `CRM e BI > Reativação de clientes: carteira, ativos, em risco, inativos, nunca compraram, valor que deixou de comprar, reativados no período, clientes por faixa de dias, evolução mensal (12 meses) e inativos por vendedor, UF, cidade, rede/grupo e segmento. Compra = nota de saída não cancelada até hoje, só nas empresas liberadas. Filtros: filial, vendedor, estado, cidade, rede, segmento, situacao (ativos, todos, bloqueados), avancado (filtro avançado de clientes), periodo_reativados (30, 90, 180, 365). Exige 394.01; valores com 394.04.` */
    reativacao.painel(req, res);
});

module.exports = router;
