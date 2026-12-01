var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");

/*
 * POST /mvto_tributo — DESCONTINUADO (etapa 6 do cálculo de impostos, decisão 18 de docs/fiscal/08_etapa6_proposta.md).
 * Não tinha chamadores (SAX Web, aplicativo, sax-separacao) e gravava errado: casava os itens pela posição, gravava o
 * DIFAL no diferimento, atualizava o CFOP pelo produto e somava o ICMS ao cad_nf a cada chamada. A gravação dos tributos
 * da nota passa a ficar dentro das gravações de nota (sub-etapa 6F). Responde 410 por uma versão; depois sai a rota.
 */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `<b>Descontinuado</b>: responde 410. Os tributos da nota são gravados pela própria gravação da nota (faturamento); o cálculo fica em POST /fiscal/impostos.` */
    console.warn(`[mvto_tributo] chamada ao endpoint descontinuado (usuário ${req.userId || '?'})`);
    res.status(410).json({
        message: 'Este recurso foi descontinuado: os tributos da nota são gravados pela gravação da nota, e o cálculo fica em POST /fiscal/impostos.',
    });
});

module.exports = router;
