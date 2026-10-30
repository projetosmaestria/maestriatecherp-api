var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var conciliacao_cartao = require("../../controllers/financeiro/conciliacao_cartao");

/* GET Empresas com a integração Conciliadora ativa */
router.get('/empresas', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Empresas com a integração com a Conciliadora ativa que o usuário pode consultar (quem não é supervisor vê só as filiais liberadas). Permissão 433.87.` */
    conciliacao_cartao.empresas(req, res);
});

/* GET Prévia da conciliação de cartões */
router.get('/previa', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Consulta na Conciliadora os pagamentos de cartão do período (data de pagamento) e localiza cada um nos lançamentos de cartão, com as regras do SAX desktop. Somente leitura: nada é gravado. Cada item vem com <b>situacao</b> (LOCALIZADO ou NAO_LOCALIZADO, como no desktop), <b>grupo</b> (prontos, atencao, nao_localizados ou baixados), o lançamento localizado ou os candidatos e o <b>motivo</b> quando não localizado. O resultado fica 10 minutos em memória; use atualizar=1 para consultar de novo. Permissão 433.87.` */
        /* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', required: true, description: 'Código da empresa/filial com a integração ativa.', example: 1 } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', required: true, description: 'Data de pagamento inicial (até 31 dias de período).', example: '2026-10-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data de pagamento final. Padrão: a inicial.', example: '2026-10-31' } */
        /* #swagger.parameters['atualizar'] = { in: 'query', type: 'string', description: 'Envie 1 para ignorar o resultado guardado e consultar a Conciliadora de novo.', example: '1' } */
    conciliacao_cartao.previa(req, res);
});

module.exports = router;
