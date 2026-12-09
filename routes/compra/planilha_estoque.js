var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var planilha = require('../../controllers/compra/planilha_estoque');

/* Compras > Estoque > Relatórios > Planilha do estoque geral (061; desktop VENDAS/RelEstoqueGeral.pas).
   Só leitura: a lista em controllers/compra/planilha_estoque.js e as contas em services/estoque/planilha_estoque.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estoque atual, geral, real e inventariado, a receber, pedidos de venda, movimentos e vendas do período e valores de cada produto, só com os setores das empresas liberadas. Filtros: <code>texto</code>, <code>filial</code>, <code>setores</code>, <code>tipos</code>, <code>cadastro</code> (todos | ativos | inativos), <code>grupo</code>, <code>subgrupo</code> (grupo:subgrupo), <code>marca</code>, <code>categoria</code>, <code>fornecedor</code>, <code>ncm</code>, <code>tabela</code>, <code>unidade</code> (saida | entrada | base), <code>estoque</code> (todas | positivo | negativo | zerado), <code>tipo_estoque</code> (atual | real | inventario), <code>data_inicial</code>, <code>data_final</code>, <code>tipo_mvto</code>, <code>somente_movimentados=S</code>, <code>transacoes</code> (filial:codigo), <code>series</code>, <code>agrupar</code> (nenhum | setor | grupo | subgrupo | marca | categoria | fornecedor | ncm: devolve o resumo por grupo), <code>abrir</code> (chave do grupo: os produtos dele), <code>codigos</code>, <code>avancado</code>, <code>colunas</code>, <code>ordem</code>, <code>offset</code>, <code>limit</code> (-1 = todos), <code>somente_total=1</code>. Custos, LBC e LBV só com 009.11. Exige 061.01.` */
    planilha.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Empresas, setores, tabelas de preço do usuário, transações e séries liberadas, listas, padrões, casas decimais e permissões da tela. Exige 061.01.` */
    planilha.opcoes(req, res);
});
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Catálogo do filtro avançado (campos, operadores, opções e filtros prontos). Exige 061.01.` */
    planilha.catalogo(req, res);
});

module.exports = router;
