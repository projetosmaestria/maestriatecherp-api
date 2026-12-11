var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var receita = require("../../controllers/geral/receita_gnre");

/* GET receitas GNRe */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as receitas GNRe (código da receita por UF, usado na guia GNRe).<br><br>
        <b>Exemplo</b>: <code>GET /receita_gnre?uf=PR&texto=100102</code>` */
    /* #swagger.parameters['uf'] = { in: 'query', type: 'string', description: 'Só as receitas da UF.', example: 'PR' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras na descrição ou no código da receita (todas precisam aparecer), ou o código interno.', example: '100102' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /receita_gnre/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'guias,parametros' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    receita.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da listagem de receitas GNRe.` */
    receita.filtros(req, res);
});

/* GET receita GNRe */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma receita GNRe.` */
    receita.read(req, res);
});

/* PUT receita GNRe */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a receita GNRe. UF, código (até 10) e descrição (até 100, em maiúsculas) obrigatórios; o código não se repete na mesma UF. Exige a permissão 699.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { uf: 'PR', codigo_gnre: '100102', descricao: 'ICMS CONSUMIDOR FINAL NÃO CONTRIBUINTE OUTRA UF POR OPERAÇÃO' } } */
    receita.update(req, res);
});

/* POST receita GNRe */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma receita GNRe. UF, código (até 10) e descrição (até 100, em maiúsculas) obrigatórios; o código não se repete na mesma UF. Exige a permissão 699.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { uf: 'PR', codigo_gnre: '100102', descricao: 'ICMS CONSUMIDOR FINAL NÃO CONTRIBUINTE OUTRA UF POR OPERAÇÃO' } } */
    receita.create(req, res);
});

/* DELETE receita(s) GNRe */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias receitas (códigos internos separados por vírgula), tudo ou nada: se alguma estiver em guias GNRe ou nos parâmetros GNRe por estado, responde 409 com a lista em <code>bloqueados</code>. Exige a permissão 699.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /receita_gnre/3,4</code>` */
    receita.delete(req, res);
});

module.exports = router;
