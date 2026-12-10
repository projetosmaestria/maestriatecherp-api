var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cartao_receber = require("../../controllers/financeiro/cartao_receber");

/* GET cartao receber */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os lançamentos de recebimento por cartão (tabela cartao_mvtos). Cada registro retornado já vem com os dados do cliente, da conta de movimento e da máquina de cartão vinculados.<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND).<br><br>
            <b>Exemplo</b> — lançamentos pendentes da filial 1: <code>GET /cartao_receber?filial=1&baixado=N</code><br>
            <b>Exemplo</b> — créditos previstos em julho/2026: <code>GET /cartao_receber?data_inicial=2026-07-01&data_final=2026-07-31</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem. Padrão: codigo desc.', example: '[{&quot;campo&quot;:&quot;data_credito&quot;,&quot;ordem&quot;:&quot;asc&quot;}]' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial/empresa.', example: 1 } */
        /* #swagger.parameters['baixado'] = { in: 'query', type: 'string', description: 'Filtra pela situação de baixa do lançamento. Valores: S (baixado) ou N (pendente).', example: 'N' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo de data_credito (AAAA-MM-DD).', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo de data_credito (AAAA-MM-DD).', example: '2026-07-31' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre por nome. Termine o texto com vírgula, ponto, mais, menos, asterisco ou aspas para buscar por código exato em vez de texto.', example: '12345' } */
    cartao_receber.index(req, res);
});

/* GET cartaos receber */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna os detalhes de um lançamento de recebimento por cartão pelo código.` */
    cartao_receber.read(req, res);
});

/* PUT cartao receber */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza um lançamento de recebimento por cartão existente.<br><br>
            <b>Corpo da requisição:</b> aceita os campos do lançamento (conta, cartao, doc_cartao, valor_bruto, valor_liq, cliente, data_credito, data_lancamento, baixado, juros, parcela).` */
    cartao_receber.update(req, res);
});

/* POST cartao receber */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um novo lançamento de recebimento por cartão.<br><br>
            <b>Corpo da requisição:</b> conta, cartao, doc_cartao, valor_bruto, valor_liq, cliente, data_credito, data_lancamento, baixado (S/N), juros, parcela. A data de cadastro é preenchida automaticamente pela API.` */
    cartao_receber.create(req, res);
});

/* DELETE cartao receber */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais lançamentos de recebimento por cartão.<br><br>
            <b>Exclusão em lote:</b> informe múltiplos códigos separados por vírgula no parâmetro id, por exemplo <code>DELETE /cartao_receber/12,15,20</code>.` */
    cartao_receber.delete(req, res);
});

module.exports = router;
