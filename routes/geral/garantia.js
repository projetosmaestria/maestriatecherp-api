var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var garantia = require("../../controllers/geral/garantia");

/* GET garantias */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as garantias (vinculadas aos produtos e às grades).<br><br>
        <b>Exemplo</b>: <code>GET /garantia?texto=12 meses&limit=20</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição (todas precisam aparecer) ou o código.', example: '12 meses' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /garantia/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'produtos' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    garantia.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de garantias.` */
    garantia.filtros(req, res);
});

/* GET garantia */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma garantia.` */
    garantia.read(req, res);
});

/* PUT garantia */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a garantia. Descrição obrigatória, gravada em maiúsculas (até 255 caracteres, sem repetir). Exige a permissão 1016.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: '12 MESES PELO FABRICANTE' } } */
    garantia.update(req, res);
});

/* POST garantia */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma garantia. Descrição obrigatória, gravada em maiúsculas (até 255 caracteres, sem repetir). Exige a permissão 1016.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: '12 MESES PELO FABRICANTE' } } */
    garantia.create(req, res);
});

/* DELETE garantia(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias garantias (códigos separados por vírgula), tudo ou nada: se alguma estiver em produtos ou grades, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 1016.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /garantia/3,4</code>` */
    garantia.delete(req, res);
});

module.exports = router;
