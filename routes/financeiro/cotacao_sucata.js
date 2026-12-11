var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cotacao = require("../../controllers/financeiro/cotacao_sucata");

/* GET cotações */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as cotações de sucata (valor por unidade de sucata, uma por data), da mais recente para a mais antiga.<br><br>
        <b>Exemplo</b>: <code>GET /cotacao_sucata?data_inicial=2026-01-01&limit=20</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Parte da data (dd/mm/aaaa), do valor ou o código.', example: '11/2026' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Data inicial (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data final (AAAA-MM-DD).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /cotacao_sucata/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'variacao,valor_anterior' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    cotacao.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de cotações de sucata.` */
    cotacao.filtros(req, res);
});

/* GET cotação vigente (antes de /:id) */
router.get('/vigente', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cotação que vale numa data, como o desktop: a de maior data até ela (sem data, hoje). <code>cotacao</code> nulo quando não há.<br><br>
        <b>Exemplo</b>: <code>GET /cotacao_sucata/vigente?data=2026-11-09</code>` */
    /* #swagger.parameters['data'] = { in: 'query', type: 'string', description: 'Data de referência (AAAA-MM-DD).' } */
    cotacao.vigente(req, res);
});

/* GET cotação */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma cotação de sucata (com <code>vigente</code> S/N).` */
    cotacao.read(req, res);
});

/* PUT cotação */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a cotação. Data obrigatória e sem repetir; valor maior que zero. Exige a permissão 717.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data: '2026-11-09', valor: 5.25 } } */
    cotacao.update(req, res);
});

/* POST cotação */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma cotação de sucata. Data obrigatória e sem repetir (uma por dia); valor maior que zero. Exige a permissão 717.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { data: '2026-11-09', valor: 5.25 } } */
    cotacao.create(req, res);
});

/* DELETE cotação(ões) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias cotações (códigos separados por vírgula). Os lançamentos de sucata guardam o valor copiado, então não há bloqueio por uso. Exige a permissão 717.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /cotacao_sucata/3,4</code>` */
    cotacao.delete(req, res);
});

module.exports = router;
