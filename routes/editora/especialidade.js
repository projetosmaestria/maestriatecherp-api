var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var especialidade = require("../../controllers/editora/especialidade");

/* GET especialidades */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Editora'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as especialidades (publico.especialidades) com a quantidade de clientes e de produtos de cada uma. Também serve de lista para escolher as especialidades nos cadastros de clientes e de produtos.<br><br>
        <b>Exemplo</b>: <code>GET /especialidade?texto=cardiologia</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Parte da descrição ou da especificação, ou o código.', example: 'cardiologia' } */
    /* #swagger.parameters['uso'] = { in: 'query', type: 'string', description: 'com = só as usadas por clientes ou produtos; sem = só as sem uso.', example: 'sem' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /especialidade/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'em_uso' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todas.', example: 100 } */
    especialidade.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Editora'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de especialidades.` */
    especialidade.filtros(req, res);
});

/* GET especialidade igual (antes de /:id) */
router.get('/repetida', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Editora'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Devolve em <code>repetida</code> a especialidade que já tem a descrição e a especificação informadas (sem diferenciar maiúsculas de minúsculas), fora o código informado; <code>null</code> se não houver.` */
    /* #swagger.parameters['descricao'] = { in: 'query', type: 'string', example: 'Medicina' } */
    /* #swagger.parameters['especificacao'] = { in: 'query', type: 'string', example: 'Cardiologia' } */
    /* #swagger.parameters['codigo'] = { in: 'query', type: 'integer', description: 'Código da especialidade em edição (ignorado na comparação).', example: 3 } */
    especialidade.repetida(req, res);
});

/* GET especialidade */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Editora'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma especialidade com a quantidade de clientes e de produtos que a usam.` */
    especialidade.read(req, res);
});

/* PUT especialidade */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Editora'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a especialidade: descrição e especificação obrigatórias, até 50 caracteres cada, sem repetir o par de outra especialidade (422 com a lista dos problemas). Exige a permissão 423.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Medicina', especificacao: 'Cardiologia' } } */
    especialidade.update(req, res);
});

/* POST especialidade */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Editora'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma especialidade: descrição e especificação obrigatórias, até 50 caracteres cada, sem repetir o par de outra especialidade (422 com a lista dos problemas). Exige a permissão 423.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Medicina', especificacao: 'Cardiologia' } } */
    especialidade.create(req, res);
});

/* DELETE especialidade(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Editora'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias especialidades (códigos separados por vírgula), tudo ou nada: se alguma for usada por clientes ou produtos, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 423.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /especialidade/3,4</code>` */
    especialidade.delete(req, res);
});

module.exports = router;
