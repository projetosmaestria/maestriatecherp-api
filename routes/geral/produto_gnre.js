var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var produto = require("../../controllers/geral/produto_gnre");

/* GET produtos GNRe */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os produtos GNRe (código do produto por UF, usado na guia GNRe).<br><br>
        <b>Exemplo</b>: <code>GET /produto_gnre?uf=PR&texto=combustivel</code>` */
    /* #swagger.parameters['uf'] = { in: 'query', type: 'string', description: 'Só os produtos da UF.', example: 'PR' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras na descrição ou no código do produto (todas precisam aparecer), ou o código interno.', example: 'combustivel' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /produto_gnre/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'guias,parametros' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    produto.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da listagem de produtos GNRe.` */
    produto.filtros(req, res);
});

/* GET produto GNRe */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um produto GNRe.` */
    produto.read(req, res);
});

/* PUT produto GNRe */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o produto GNRe. Descrição gravada em maiúsculas. UF, código (até 10) e descrição (até 200) obrigatórios; o código não se repete na mesma UF. Exige a permissão 700.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { uf: 'PR', codigo_gnre: '89', descricao: 'COMBUSTIVEIS' } } */
    produto.update(req, res);
});

/* POST produto GNRe */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um produto GNRe. Descrição gravada em maiúsculas. UF, código (até 10) e descrição (até 200) obrigatórios; o código não se repete na mesma UF. Exige a permissão 700.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { uf: 'PR', codigo_gnre: '89', descricao: 'COMBUSTIVEIS' } } */
    produto.create(req, res);
});

/* DELETE produto(s) GNRe */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários produtos (códigos internos separados por vírgula), tudo ou nada: se algum estiver em guias GNRe ou nos parâmetros GNRe por estado, responde 409 com a lista em <code>bloqueados</code>. Exige a permissão 700.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /produto_gnre/3,4</code>` */
    produto.delete(req, res);
});

module.exports = router;
