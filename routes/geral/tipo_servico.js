var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var tipo = require("../../controllers/geral/tipo_servico");

/* GET tipos de serviços */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os tipos de serviços (código na Lista de Serviços da LC 116/03), em ordem de código LC.<br><br>
        <b>Exemplo</b>: <code>GET /tipo_servico?texto=14.01</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição, código LC (14.01, ou só o item 14) ou o código.', example: '14.01' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /tipo_servico/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'servicos,item_lc' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    tipo.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de tipos de serviços.` */
    tipo.filtros(req, res);
});

router.get('/lista_servicos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca na lista de serviços da LC 116/03 (código ou palavras da descrição); <code>tipo</code> traz o tipo de serviço que já usa o código.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: 'informatica' } */
    tipo.listaServicos(req, res);
});

/* GET tipo de serviço */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um tipo de serviço, com a descrição do item na LC 116/03 e quantos serviços o usam.` */
    tipo.read(req, res);
});

/* PUT tipo de serviço */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o tipo de serviço. Código LC de 1.01 a 99.99, existente na lista da LC 116 e sem repetir; descrição obrigatória. Exige a permissão 054.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { cod_lista: '14.01', descricao: 'MANUTENÇÃO' } } */
    tipo.update(req, res);
});

/* POST tipo de serviço */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um tipo de serviço. Código LC de 1.01 a 99.99, existente na lista da LC 116 e sem repetir; descrição obrigatória. Exige a permissão 054.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { cod_lista: '14.01', descricao: 'MANUTENÇÃO' } } */
    tipo.create(req, res);
});

/* DELETE tipo(s) de serviço */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários tipos (códigos separados por vírgula), tudo ou nada: se algum estiver em serviços, responde 409 com a lista em bloqueados e nada é excluído. Exige a permissão 054.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /tipo_servico/3,4</code>` */
    tipo.delete(req, res);
});

module.exports = router;
