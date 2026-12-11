var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cartoes = require("../../controllers/financeiro/cartoes");

/* GET cartao */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as máquinas/operadoras de cartão cadastradas (tabela ct_cartao). Cada registro retornado já vem com os dados da conta de movimento vinculada (campo conta).<br><br>
            <b>Como funciona a busca:</b> os filtros abaixo são opcionais e combináveis.<br><br>
            <b>Exemplo de busca textual</b> — por nome: <code>GET /cartoes?texto=Stone</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem. Padrão: codigo desc.', example: '[{&quot;campo&quot;:&quot;nome&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre por nome. Termine o texto com vírgula, ponto, mais, menos, asterisco ou aspas para buscar por código exato em vez de texto.', example: 'Stone' } */
    cartoes.index(req, res);
});

/* GET cartaos */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna os detalhes de uma máquina/operadora de cartão pelo código.` */
    cartoes.read(req, res);
});

/* PUT cartao */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza uma máquina/operadora de cartão existente.<br><br>
            <b>Corpo da requisição:</b> aceita os campos do cadastro (conta, cartao, nome, tipo_car — C ou D, tipo_fin — A ou L, ativo, juros).` */
    cartoes.update(req, res);
});

/* POST cartao */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria uma nova máquina/operadora de cartão.<br><br>
            <b>Corpo da requisição:</b> conta (código da conta de movimento), cartao, nome, tipo_car (C ou D), tipo_fin (A ou L), ativo (S/N), juros. A data de cadastro é preenchida automaticamente pela API.` */
    cartoes.create(req, res);
});

/* DELETE cartao */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove uma ou mais máquinas/operadoras de cartão.<br><br>
            <b>Exclusão em lote:</b> informe múltiplos códigos separados por vírgula no parâmetro id, por exemplo <code>DELETE /cartoes/12,15,20</code>.` */
    cartoes.delete(req, res);
});

module.exports = router;
