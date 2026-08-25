var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var banco = require("../../controllers/financeiro/banco");

/* GET bancos */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os bancos cadastrados.<br><br>
            <b>Exemplo</b> — buscar por nome ou código: <code>GET /banco?texto=itau</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem. Padrão: codigo desc.', example: '[{campo:nome,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre por código ou nome do banco.', example: 'itau' } */
	banco.index(req, res);
});

/* GET banco */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna os dados de um banco pelo código.` */
	banco.read(req, res);
});

module.exports = router;
