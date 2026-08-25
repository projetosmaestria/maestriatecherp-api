var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tipo_receb = require("../../controllers/financeiro/tipo_recebimento");

/* GET tipos recebimento */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os tipos de recebimento cadastrados (ex.: boleto, cartão, dinheiro).<br><br>
            <b>Exemplo</b> — tipos de recebimento aceitos pelo cliente 340: <code>GET /tipo_recebimento?cliente=340</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem. Padrão: codigo desc.', example: '[{campo:nome,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre por código (PK, sujeita ao hashing configurado) ou nome do tipo de recebimento.', example: 'boleto' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra pelo campo ativo (S ou N).', example: 'S' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Código do cliente. Quando informado, retorna apenas os tipos de recebimento vinculados a esse cliente (tabela cliente_tipos_recebimento).', example: 340 } */
	tipo_receb.index(req, res);
});

/* GET tipo recebimento */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna os dados de um tipo de recebimento pelo código.` */
	tipo_receb.read(req, res);
});

module.exports = router;
