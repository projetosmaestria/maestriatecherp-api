var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var detalhamento = require("../../controllers/geral/detalhamento_gnre");

/* GET detalhamentos GNRe */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os detalhamentos GNRe (código do detalhamento da receita por UF, usado na guia GNRe).<br><br>
        <b>Exemplo</b>: <code>GET /detalhamento_gnre?uf=PR&texto=icms</code>` */
    /* #swagger.parameters['uf'] = { in: 'query', type: 'string', description: 'Só os detalhamentos da UF.', example: 'PR' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras na descrição ou no código do detalhamento (todas precisam aparecer), ou o código interno.', example: 'icms' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /detalhamento_gnre/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'guias,parametros' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    detalhamento.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da listagem de detalhamentos GNRe.` */
    detalhamento.filtros(req, res);
});

/* GET detalhamento GNRe */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um detalhamento GNRe.` */
    detalhamento.read(req, res);
});

/* PUT detalhamento GNRe */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o detalhamento GNRe. UF, código (até 10) e descrição (até 200) obrigatórios; o código não se repete na mesma UF. Exige a permissão 711.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { uf: 'PR', codigo_gnre: '000055', descricao: 'ICMS SUBSTITUIÇÃO TRIBUTÁRIA POR OPERAÇÃO' } } */
    detalhamento.update(req, res);
});

/* POST detalhamento GNRe */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um detalhamento GNRe. UF, código (até 10) e descrição (até 200) obrigatórios; o código não se repete na mesma UF. Exige a permissão 711.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { uf: 'PR', codigo_gnre: '000055', descricao: 'ICMS SUBSTITUIÇÃO TRIBUTÁRIA POR OPERAÇÃO' } } */
    detalhamento.create(req, res);
});

/* DELETE detalhamento(s) GNRe */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários detalhamentos (códigos internos separados por vírgula), tudo ou nada: se algum estiver em guias GNRe ou nos parâmetros GNRe por estado, responde 409 com a lista em <code>bloqueados</code>. Exige a permissão 711.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /detalhamento_gnre/3,4</code>` */
    detalhamento.delete(req, res);
});

module.exports = router;
