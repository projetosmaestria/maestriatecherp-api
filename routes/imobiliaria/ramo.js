var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ramo = require("../../controllers/imobiliaria/ramo");

/* GET ramos de atividade */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os ramos de atividade (principal.ramos) com a quantidade de clientes de cada um. Também serve de busca para o cadastro de clientes.<br><br>
        <b>Exemplo</b>: <code>GET /ramo?texto=comercio</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Parte da descrição ou código do ramo.', example: 'comercio' } */
    /* #swagger.parameters['uso'] = { in: 'query', type: 'string', description: 'com = só ramos usados por clientes; sem = só os sem clientes.', example: 'sem' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /ramo/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'data_alteracao' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    ramo.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de ramos de atividade.` */
    ramo.filtros(req, res);
});

/* GET ramo com a mesma descrição (antes de /:id) */
router.get('/repetido', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Devolve em <code>repetido</code> o ramo que já tem a descrição informada (sem diferenciar maiúsculas de minúsculas), fora o código informado; <code>null</code> se não houver.` */
    /* #swagger.parameters['descricao'] = { in: 'query', type: 'string', example: 'Chopperia' } */
    /* #swagger.parameters['codigo'] = { in: 'query', type: 'integer', description: 'Código do ramo em edição (ignorado na comparação).', example: 3 } */
    ramo.repetido(req, res);
});

/* GET ramo de atividade */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um ramo de atividade com as datas e a quantidade de clientes.` */
    ramo.read(req, res);
});

/* PUT ramo de atividade */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a descrição do ramo (obrigatória, até 200 caracteres, sem repetir a de outro ramo; 422 com a lista dos problemas). Exige a permissão 446.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Comércio de alimentos e bebidas' } } */
    ramo.update(req, res);
});

/* POST ramo de atividade */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um ramo de atividade: descrição obrigatória, até 200 caracteres, sem repetir a de outro ramo (422 com a lista dos problemas). Exige a permissão 446.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Comércio de alimentos e bebidas' } } */
    ramo.create(req, res);
});

/* DELETE ramo(s) de atividade */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários ramos (códigos separados por vírgula), tudo ou nada: se algum for usado por clientes, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 446.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /ramo/3,4</code>` */
    ramo.delete(req, res);
});

module.exports = router;
