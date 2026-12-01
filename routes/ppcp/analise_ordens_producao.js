var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var analise = require("../../controllers/ppcp/analise_ordens_producao");

/* GET Acompanhamento das ordens de produção (CRM e BI > PPCP) */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['PPCP'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Acompanhamento das ordens de produção: OPs do período (pela data de início ou pela previsão de término), quantidade a produzir e produzida, em atraso, comparadas com o período anterior; operações por etapa e situação; abertas × encerradas. Permissão 424.01; empresas liberadas e, sem 400.12, só as OPs do usuário.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_base'] = { in: 'query', type: 'string', enum: ['inicio', 'previsao'] } */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', enum: ['A', 'E'] } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['finalizadas'] = { in: 'query', type: 'integer', description: '1 inclui as operações finalizadas no gráfico por operação' } */
    analise.painel(req, res);
});

/* GET Lista das ordens de produção do acompanhamento */
router.get('/lista', verificarjwt, (req, res) => {
        /* #swagger.tags = ['PPCP'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `OPs do acompanhamento (mesmos filtros), da mais recente para a mais antiga, com o total.` */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    analise.lista(req, res);
});

/* GET Operações de uma ordem de produção */
router.get('/:id/operacoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['PPCP'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Operações (etapas) da OP com a situação, a célula e o início/término apontados ou previstos.` */
    analise.operacoes(req, res);
});

module.exports = router;
