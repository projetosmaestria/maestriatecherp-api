var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var pedidosProduto = require("../../controllers/vendas/pedidos_produto");

/* GET relatório de pedidos por produto */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Relatório de pedidos por produto (itens de produto de pro_orca com o pedido/orçamento). Exige 026.01. Só empresas liberadas para o usuário. <code>visao=itens</code> (uma linha por item, unidade vendida) ou <code>produto</code> (uma linha por produto, unidade do estoque; <code>agrupar=empresa|vendedor|transportadora|cliente</code>). Filtros: <code>fase</code> (pedidos, orcamentos, ambos), <code>situacao</code> (P:AI,P:AP,O:EA...), <code>tipo</code> (vendas, contratos, devolucoes, todos), <code>data_base</code> (auto, cadastro, pedido, previsao), <code>data_inicial</code>/<code>data_final</code>, <code>empresa</code>, <code>vendedor</code>, <code>produto</code>, <code>grupo</code>, <code>marca</code>, <code>fornecedor</code> (último fornecedor do produto), <code>cliente</code>, <code>transportadora</code>, <code>texto</code>, <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code>, <code>colunas=a,b,c</code>, <code>offset</code>, <code>limit</code> (-1 = todos), <code>ordem=[{"campo":"produto_descricao","ordem":"asc"}]</code>. Devolve <code>totais</code> (itens, pedidos, produtos, total, peso).` */
	pedidosProduto.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado de pedidos por produto e opções dos filtros da tela (026.01).` */
	pedidosProduto.filtros(req, res);
});

module.exports = router;
