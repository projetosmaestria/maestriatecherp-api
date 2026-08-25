var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var mvto_tributo = require("../../controllers/financeiro/mvto_tributo");

/* POST mvto_tributos */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Calcula e grava os tributos (ICMS, IPI, PIS, COFINS, DIFAL) de cada item de um faturamento (chave_mvto), um registro por produto em mvto_tributo.<br><br>
            O cálculo dos impostos é delegado ao service de pedidos (PedidoService.imposto), a partir do corpo enviado. Além de gravar os tributos, o CFOP de cada item em mvto_produtos é atualizado com o valor calculado, e o total de base/valor de ICMS do faturamento correspondente (faturamentos) é somado ao já existente.<br><br>
            <b>Corpo esperado (JSON)</b> — <code>chave_mvto</code> (código do faturamento) e <code>produtos</code> (array com, no mínimo, <code>produto_id</code> e <code>sequencia</code> de cada item), além dos demais campos exigidos pelo cálculo de impostos.` */
    mvto_tributo.create(req, res);
});

module.exports = router;
