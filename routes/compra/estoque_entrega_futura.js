var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var entregaFutura = require('../../controllers/compra/estoque_entrega_futura');

/* Compras > Estoque > Relatório de estoque e entrega futura (051.02; custos com 009.11; desktop u_relEstoqueEntregaFutura.pas).
   Só leitura: o cálculo em services/estoque/entrega_futura.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Estoque dos setores ao fim da data, o que os pedidos de venda em aberto feitos até a data têm a entregar e o saldo (estoque − a entregar), com o custo do saldo pelo custo médio ou pelo último custo (009.11). Filtros: <code>data</code> (padrão hoje), <code>filial</code>, <code>setor</code> (sem setor: os liberados que compõem o estoque atual), <code>grupos</code> (lista), <code>tipo_pedido</code>, <code>texto</code>, <code>exibir</code> (todos | com_pedidos | falta), <code>unidade</code> (base | saida), <code>custo</code> (medio | ultimo), <code>agrupar=S|N</code>, <code>detalhes=S</code> (pedidos de cada produto), <code>offset</code>, <code>limit</code> (-1 = todos). Exige 051.02.` */
    entregaFutura.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Empresas e setores liberados ao usuário, grupos de produtos, tipos de pedido, listas, padrões e casas decimais da tela. Exige 051.02.` */
    entregaFutura.opcoes(req, res);
});

module.exports = router;
