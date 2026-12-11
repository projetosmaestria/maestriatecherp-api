var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var anp = require("../../controllers/geral/tabela_anp");

/* GET tabela ANP */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista a tabela ANP (códigos de produto da Agência Nacional do Petróleo para combustíveis), em ordem de descrição. Exige a permissão 472.01.<br><br>
        <b>Exemplo</b>: <code>GET /tabela_anp?texto=diesel</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição ou o início do código ANP.', example: 'diesel' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /tabela_anp/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'produtos,repetidos' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;codigo_anp&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    anp.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da tabela ANP.` */
    anp.filtros(req, res);
});

/* GET item da tabela ANP */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o item da tabela ANP, com os produtos que usam o código e as outras linhas com o mesmo código.` */
    anp.read(req, res);
});

/* PUT item da tabela ANP */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o item. O código ANP não se repete e só pode ser trocado enquanto nenhum produto o usa. Exige a permissão 472.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigo_anp: 820101001, descricao: 'BIODIESEL B100', indicador_origem_combustivel: 'S' } } */
    anp.update(req, res);
});

/* POST item da tabela ANP */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um item na tabela ANP (código de 1 a 9 dígitos, sem repetir). Exige a permissão 472.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { codigo_anp: 820101001, descricao: 'BIODIESEL B100', indicador_origem_combustivel: 'S' } } */
    anp.create(req, res);
});

/* DELETE item(ns) da tabela ANP */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários itens (IDs separados por vírgula), tudo ou nada: se um código usado em produtos ficaria sem nenhuma linha na tabela, responde 409 com a lista em bloqueados e nada é excluído. Exige a permissão 472.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /tabela_anp/3,4</code>` */
    anp.delete(req, res);
});

module.exports = router;
