var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var despesa = require("../../controllers/financeiro/despesa_viagem");

/* GET despesas */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as despesas de viagem (tipos de despesa com o valor padrão, usados nos itens da Solicitação de Viagem), pela descrição.<br><br>
        <b>Exemplo</b>: <code>GET /despesa_viagem?ativo=S&texto=alimen</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição (todas precisam aparecer) ou o código.', example: 'alimentacao' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S só as ativas, N só as inativas; vazio todas.', example: 'S' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /despesa_viagem/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'solicitacoes' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    despesa.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de despesas de viagem.` */
    despesa.filtros(req, res);
});

/* GET despesa */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma despesa de viagem.` */
    despesa.read(req, res);
});

/* PUT despesa */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a despesa. Descrição obrigatória e sem repetir; valor zero ou maior; ativo S/N. Exige a permissão 200.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Alimentação', valor: 80, ativo: 'S' } } */
    despesa.update(req, res);
});

/* POST despesa */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma despesa de viagem. Descrição obrigatória e sem repetir; valor zero ou maior; ativo S/N (padrão S). Exige a permissão 200.01.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Alimentação', valor: 80, ativo: 'S' } } */
    despesa.create(req, res);
});

/* DELETE despesa(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias despesas (códigos separados por vírgula), tudo ou nada: se alguma estiver em solicitação de viagem, responde 409 com a lista em <code>bloqueados</code> e nada é excluído (o caminho é inativar). Exige a permissão 200.03.<br><br>
        <b>Exemplo</b>: <code>DELETE /despesa_viagem/3,4</code>` */
    despesa.delete(req, res);
});

module.exports = router;
