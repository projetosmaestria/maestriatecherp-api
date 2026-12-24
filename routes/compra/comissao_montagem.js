var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var comissaoMontagem = require('../../controllers/compra/comissao_montagem');

/* Compras e Estoque > Montagem > Comissão sobre montagem (063.05; desktop u_relatorioComissaoMontagem.pas).
   Só leitura: consulta e cálculo em services/estoque/comissao_montagem.js. */

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Comissão de cada responsável pelos produtos dos lotes de montagem, como o relatório do desktop: uma linha por responsável × produto do lote, valor unitário de prod_comis_montagem (empresa + setor + produto) e a regra do lote grande (grupo 1, subgrupo 2, 250 ou mais: quantidade dividida entre os responsáveis e 1,82 por unidade com mais de um). Subtotais por grupo e total geral. Filtros: <code>periodo</code> (finalizacao | abertura), <code>data_inicial</code> e <code>data_final</code> (obrigatórias), <code>situacao</code> (todos | A | F), <code>produto</code>, <code>setor</code>, <code>responsavel</code>, <code>lote</code>, <code>agrupar</code> (lote | produto | responsavel), <code>offset</code>, <code>limit</code> (-1 = todos), <code>insumos</code> (1 = componentes de cada produto do lote, com a quantidade e a montada). Até 20.000 linhas por filtro. Exige 063.05.` */
    comissaoMontagem.index(req, res);
});
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.description = `Setores das empresas liberadas, períodos, situações, agrupamentos e a regra do lote grande. Exige 063.05.` */
    comissaoMontagem.opcoes(req, res);
});

module.exports = router;
