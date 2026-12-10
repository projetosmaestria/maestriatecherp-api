var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var centro = require("../../controllers/geral/centro_distribuicao");

/* GET centros de distribuição */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os centros de distribuição (usados pelas integrações Precode, Tray, TrayCorp, Intelipost e Web Continental).<br><br>
        <b>Exemplo</b>: <code>GET /centro_distribuicao?ativo=S&texto=sao paulo</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição (todas precisam aparecer) ou o código.', example: 'sao paulo' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'S = só ativos; N = só inativos; vazio = todos.', example: 'S' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /centro_distribuicao/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'data_cadastro' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    centro.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de centros de distribuição.` */
    centro.filtros(req, res);
});

/* GET centro(s) de distribuição */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um centro de distribuição.` */
    centro.read(req, res);
});

/* PUT centro(s) de distribuição */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o centro de distribuição. Descrição obrigatória e sem repetir; código TrayCorp só com números. A data de cadastro não muda. Exige a permissão 1019.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'SAO PAULO', ativo: 'S', traycorp_id: '12', precode_id: '1', intelipost_id: '' } } */
    centro.update(req, res);
});

/* POST centro(s) de distribuição */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um centro de distribuição (ativo, data de cadastro = agora). Descrição obrigatória e sem repetir; código TrayCorp só com números. Exige a permissão 1019.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'SAO PAULO', ativo: 'S', traycorp_id: '12', precode_id: '1', intelipost_id: '' } } */
    centro.create(req, res);
});

/* DELETE centro(s) de distribuição */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários centros (códigos separados por vírgula), tudo ou nada: se algum estiver nas integrações (produtos, grades, padronizados ou setores), responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 1019.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /centro_distribuicao/3,4</code>` */
    centro.delete(req, res);
});

module.exports = router;
