var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var pendentes = require('../../controllers/vendas/produtos_pendentes');

/* Vendas > Relatórios gerenciais > Produtos pendentes (025; desktop VENDAS/RelProdVendidos.pas). Só leitura: a lista
   e as contas em controllers/vendas/produtos_pendentes.js e services/vendas/produtos_pendentes.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Itens de pedidos de venda pendentes (situações AI, AP e FP) das empresas liberadas, na unidade base, com o estoque e o atendimento (estoque distribuído do pedido mais antigo para o mais novo). Filtros: <code>texto</code>, <code>tipo_data</code> (cadastro | pedido | previsao), <code>data_inicial</code>, <code>data_final</code>, <code>situacoes</code> (AI,AP,FP), <code>atendimento</code> (atende | parcial | sem | completo), <code>agrupar</code> (pedido | produto | cliente | transportadora | vendedor), <code>cliente</code>, <code>vendedor</code>, <code>transportadora</code>, <code>ult_fornecedor</code>, <code>filial</code>, <code>setor</code>, <code>grupo</code>, <code>marca</code>, <code>destacados</code> (mostrar | ocultar | descontar), <code>avancado</code>, <code>colunas</code>, <code>ordem</code>, <code>offset</code>, <code>limit</code> (-1 = todos), <code>somente_total=1</code>. Custos só com 009.11. Exige 025.01.` */
    pendentes.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.description = `Setores, empresas e vendedores para os filtros, padrões, casas decimais das vendas, nomes de Identificação 1/2 e marca, e permissões da tela. Exige 025.01.` */
    pendentes.opcoes(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.description = `Catálogo do filtro avançado (campos, operadores, opções e filtros prontos). Exige 025.01.` */
    pendentes.catalogo(req, res);
});
router.get('/estoque/:produto', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.description = `Estoque do produto por setor (setores das empresas liberadas, unidade base) e o total pendente dele. Exige 025.01.` */
    pendentes.estoqueProduto(req, res);
});

module.exports = router;
