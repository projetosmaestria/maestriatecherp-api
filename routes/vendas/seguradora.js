var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var seguradora = require("../../controllers/vendas/seguradora");

/* GET seguradoras */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as seguradoras (seguro da carga informado no MDF-e).<br><br>
        <b>Exemplo</b>: <code>GET /seguradora?texto=porto&limit=20</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras no nome, CNPJ, responsável ou CPF do responsável (todas precisam aparecer), ou o código.', example: 'porto' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /seguradora/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'cpf_responsavel,mdfes' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;nome&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    seguradora.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de seguradoras.` */
    seguradora.filtros(req, res);
});

/* GET seguradora */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna uma seguradora.` */
    seguradora.read(req, res);
});

/* PUT seguradora */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera a seguradora. Nome obrigatório e sem repetir; CNPJ e CPF/CNPJ do responsável, se informados, válidos (gravados formatados). Exige a permissão 1018.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { nome: 'SEGURADORA EXEMPLO', cnpj: '11.222.333/0001-81', nome_responsavel: 'TRANSPORTES EXEMPLO', cpf_responsavel: '529.982.247-25', numero_apolice: '1234567', numero_averbacao: '000123' } } */
    seguradora.update(req, res);
});

/* POST seguradora */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra uma seguradora (data de cadastro = hoje). Nome obrigatório e sem repetir; CNPJ e CPF/CNPJ do responsável, se informados, válidos (gravados formatados). Exige a permissão 1018.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { nome: 'SEGURADORA EXEMPLO', cnpj: '11.222.333/0001-81', nome_responsavel: 'TRANSPORTES EXEMPLO', cpf_responsavel: '529.982.247-25', numero_apolice: '1234567', numero_averbacao: '000123' } } */
    seguradora.create(req, res);
});

/* DELETE seguradora(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui uma ou várias seguradoras (códigos separados por vírgula), tudo ou nada: se alguma estiver em MDF-e, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 1018.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /seguradora/3,4</code>` */
    seguradora.delete(req, res);
});

module.exports = router;
