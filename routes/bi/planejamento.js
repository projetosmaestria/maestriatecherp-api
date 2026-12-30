var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/bi/planejamento');

/*
 * BI > Planejamento estratégico: painel (1078) e Metas e indicadores (1080). As permissões são conferidas no controller.
 */
var router = express.Router();

/* GET painel dos indicadores (filial, competencia AAAA-MM) */
router.get('/painel', verificarjwt, c.painel);
/* GET configuração da empresa no ano (filial, ano) */
router.get('/configuracao', verificarjwt, c.lerConfiguracao);
/* PUT indicadores acompanhados e responsáveis */
router.put('/configuracao/indicadores', verificarjwt, c.gravarIndicadores);
/* PUT metas por mês */
router.put('/configuracao/metas', verificarjwt, c.gravarMetas);
/* PUT pesos de influência */
router.put('/configuracao/pesos', verificarjwt, c.gravarPesos);

module.exports = router;
