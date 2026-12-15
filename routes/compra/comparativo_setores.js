var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var comparativo = require('../../controllers/compra/comparativo_setores');

/* Compras > Estoque > Relatórios > Estoque comparativo entre setores (051.02; desktop uRelEstoqueComparativoSetores.pas).
   Só leitura: o cálculo em services/estoque/comparativo_setores.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Produtos que saíram do setor de destino no período (faturamento e transferência), com estoque atual, pedidos de venda e estoque real do destino e da origem e o saldo a transferir (menor entre as saídas e o estoque real da origem), em ordem de descrição. Filtros: <code>origem</code> e <code>destino</code> (obrigatórios e diferentes), <code>data_inicial</code>, <code>data_final</code> (até 2 anos), <code>situacao</code> (estoque atual da origem: todas | negativo | positivo | zerado), <code>exibir_zero=S</code>, <code>incluir_transferidos=S</code>, <code>unidade</code> (base | saida), <code>texto</code>, <code>offset</code>, <code>limit</code> (-1 = todos). Exige 051.02.` */
    comparativo.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Setores liberados ao usuário, situações do estoque, unidades, padrões, casas decimais e limites da tela. Exige 051.02.` */
    comparativo.opcoes(req, res);
});

module.exports = router;
