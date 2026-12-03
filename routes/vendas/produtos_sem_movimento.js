var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var semMovimento = require('../../controllers/vendas/produtos_sem_movimento');

/* Vendas > Relatórios gerenciais > Produtos sem movimentação (1044; desktop _Shared/forms_relatorio/u_relProdutosSemMovimentacao.pas).
   Só leitura: a lista e as contas em controllers/vendas/produtos_sem_movimento.js e services/vendas/produtos_sem_movimento.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Produtos com giro no período igual ou abaixo do mínimo (vendas × 100 ÷ (estoque anterior + compras)), na unidade base, só com os setores das empresas liberadas. Filtros: <code>texto</code>, <code>filial</code>, <code>setor</code>, <code>dias</code> (30), <code>data_inicial</code>, <code>data_final</code> (hoje), <code>giro_minimo</code> (0 a 100, padrão 10; 422 fora disso), <code>estoque</code> (todas | positivo | zerado | negativo), <code>cadastro</code> (ativos | inativos | todos), <code>marca</code>, <code>grupo</code>, <code>subgrupo</code> (grupo:subgrupo), <code>agrupar</code> (nenhum | marca | grupo | subgrupo), <code>codigos</code>, <code>avancado</code>, <code>colunas</code>, <code>ordem</code>, <code>offset</code>, <code>limit</code> (-1 = todos), <code>somente_total=1</code>. Custos e valor parado só com 009.11. Exige 1044.01.` */
    semMovimento.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.description = `Empresas e setores liberados para os filtros, padrões, casas decimais da quantidade, nomes de Identificação 1/2 e marca, e permissões da tela. Exige 1044.01.` */
    semMovimento.opcoes(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.description = `Catálogo do filtro avançado (campos, operadores, opções e filtros prontos). Exige 1044.01.` */
    semMovimento.catalogo(req, res);
});

module.exports = router;
