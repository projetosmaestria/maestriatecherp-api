var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var produtosLocados = require("../../controllers/vendas/produtos_locados");

/* GET relatório de produtos locados */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Relatório de produtos locados (produtos_locados com a nota de locação, a série e o cliente). Exige 1042.01 (e 1042.02 para <code>limit=-1</code>, a exportação). Só empresas liberadas para o usuário. <code>visao=itens</code> (uma linha por série), <code>produto</code> ou <code>cliente</code> (somadas). Situação calculada: L locado, D devolvido, R retorno sem registro (voltou por nota de entrada sem o controle), N devolução não registrada (locada de novo), V vendido. Filtros: <code>situacao</code> (locados, devolvidos, todos; padrão locados), <code>data_inicial</code>/<code>data_final</code> (data da locação), <code>empresa</code>, <code>transacao</code>, <code>produto</code>, <code>grupo</code>, <code>cliente</code>, <code>texto</code>, <code>avancado</code> (JSON; 422 se inválido), <code>somente_total=1</code>, <code>colunas=a,b,c</code>, <code>offset</code>, <code>limit</code>, <code>ordem=[{"campo":"data_locacao","ordem":"desc"}]</code>. Devolve <code>totais</code> e <code>avisos.transacoes_sem_controle</code>.` */
	produtosLocados.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Vendas'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Catálogo do filtro avançado de produtos locados e opções dos filtros da tela (1042.01).` */
	produtosLocados.filtros(req, res);
});

module.exports = router;
