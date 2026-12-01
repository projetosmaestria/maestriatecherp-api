var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var analise = require("../../controllers/financeiro/analise_cartoes");

/* GET Análise de cartões */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Análise dos lançamentos de cartão (CRM e BI): no período (pela data de lançamento ou de crédito), valor bruto, líquido, taxas, recebido, a receber e atrasado com o mesmo período um mês antes; 12 meses; por cartão, por conta e crédito × débito; o que falta receber nas próximas 8 semanas e os atrasados por faixa de dias. Permissão 158.01; empresas liberadas ao usuário.` */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_base'] = { in: 'query', type: 'string', enum: ['lancamento', 'credito'] } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['conta'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['cartao'] = { in: 'query', type: 'string', description: 'Nome do cartão' } */
    analise.painel(req, res);
});

/* GET Lançamentos de cartão da análise */
router.get('/lancamentos', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lançamentos de cartão da análise (mesmos filtros), com o total e as somas dos filtros. situacao: recebido, a_receber ou atrasado.` */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', enum: ['recebido', 'a_receber', 'atrasado'] } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', enum: ['lancamento', 'credito', 'conta', 'cartao', 'bruto', 'liquido'] } */
        /* #swagger.parameters['direcao'] = { in: 'query', type: 'string', enum: ['asc', 'desc'] } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
    analise.lancamentos(req, res);
});

module.exports = router;
