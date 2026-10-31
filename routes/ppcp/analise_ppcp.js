var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var analise = require("../../controllers/ppcp/analise_ppcp");

/* GET Tela inicial do PPCP */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['PPCP'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Tela inicial do PPCP: posição de hoje das ordens de produção (em aberto, em andamento, pausadas, atrasadas, urgentes), carga por célula de trabalho e as OPs que precisam de atenção; produção do período (OPs encerradas, quantidade produzida e perdida, % de perda, no prazo) comparada com o mesmo período um mês antes, 12 meses e perdas por motivo. Permissão 424.01; empresas liberadas ao usuário e, sem 400.12, só as OPs dele.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    analise.painel(req, res);
});

module.exports = router;
