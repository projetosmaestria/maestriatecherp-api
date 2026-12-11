var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var produtosSetores = require('../../controllers/compra/produtos_setores');

/* Compras > Estoque > Relatórios > Produtos nos setores (051.02; desktop VENDAS/RelProdutoSetor.pas).
   Só leitura: a consulta em services/estoque/produtos_setores.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Saldo de cada produto nos setores liberados ao usuário, em ordem de setor e descrição, com subtotais por setor e total geral. Filtros: <code>filial</code>, <code>setores</code>, <code>produto</code>, <code>marca</code>, <code>grupo</code>, <code>subgrupo</code> (grupo:subgrupo), <code>fornecedor</code> (último fornecedor), <code>estoque</code> (todas | negativo | positivo | zerado), <code>cadastro</code> (ativos | inativos | todos; padrão ativos), <code>lotes=S</code> (lotes/séries de cada linha), <code>texto</code>, <code>tabela</code>, <code>offset</code>, <code>limit</code> (-1 = todos). Custos e preço de venda só com 009.11. Exige 051.02.` */
    produtosSetores.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Empresas, setores liberados, tabelas de preço do usuário, situações, casas decimais e permissões da tela. Exige 051.02.` */
    produtosSetores.opcoes(req, res);
});

module.exports = router;
