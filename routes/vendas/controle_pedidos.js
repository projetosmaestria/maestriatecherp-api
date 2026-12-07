var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var controle = require("../../controllers/vendas/controle_pedidos");

/* Vendas > Controle de pedidos do SAX Web: pedidos com a etapa da entrega (quadro e lista). Só consulta. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Pedidos de venda (fase de pedido, sem os cancelados) com a <code>etapa</code> da entrega: <code>pedido</code> (a faturar), <code>faturado</code> (situação Faturado/Faturado parcial ou nota de saída válida), <code>transito</code> (rastreamento com coleta e sem entrega) e <code>entregue</code>. Nota válida = de cliente, transação de saída, não cancelada nem denegada (as notas de fornecedor também usam o campo do pedido e não contam). Mesmas permissões e filtros de GET /pedidos_venda com tela=pedidos (019.03/019.04; sem 019.09 só os do usuário; empresas e setores liberados): <code>situacao</code> (AI, AP, FP, FI, BM ou <code>todas</code>; padrão AI,AP,FP,FI), <code>filial</code>, <code>vendedor</code>, <code>cliente</code>, <code>status</code>, <code>origem</code>, <code>data_tipo</code>/<code>data_inicio</code>/<code>data_fim</code>, <code>texto</code>, <code>avancado</code>, <code>colunas</code> (catálogo em GET /grid_preferencia/vendas_controle_pedidos), <code>ordem</code>, <code>offset</code>, <code>limit</code> (até 100; -1 = todos) e <code>somente_total=1</code>, mais <code>projeto</code>, <code>etapa</code> (lista) e <code>ecommerce</code>=S. Cada linha traz notas, último código de rastreio, coleta, previsão e entrega do rastreamento, transportadora, projeto, canal de e-commerce e o prazo (<code>previsao</code>, <code>dias_para_entrega</code>, <code>prazo</code>=atrasado|proximo|em_dia).` */
    controle.index(req, res);
});

router.get('/totais', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Quantidade e valor de cada etapa (pedido, faturado, transito, entregue) com os filtros de GET /controle_pedidos (o de etapa é ignorado).` */
    controle.totais(req, res);
});

router.get('/:id/entregas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Notas de saída válidas do pedido com o rastreamento de cada uma (código, coleta, previsão, entrega e observações) e o rastreamento gravado só com o pedido. 404 se o pedido não estiver visível ao usuário (mesmas regras da listagem).` */
    controle.entregas(req, res);
});

module.exports = router;
