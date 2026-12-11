var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var grupo_servico = require("../../controllers/compra/grupo_servico");

/* GET grupos de serviços */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os grupos de serviços (cad_sgru), com a quantidade de serviços de cada um.<br><br>
        <b>Exemplo</b>: <code>GET /grupo_servico?texto=frete&limit=20</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras do nome (todas precisam aparecer) ou o código.', example: 'frete' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /grupo_servico/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'data_cadastro' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;nome&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    grupo_servico.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de grupos de serviços.` */
    grupo_servico.filtros(req, res);
});

/* GET grupo de serviços */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um grupo de serviços com a data de cadastro e a quantidade de serviços.` */
    grupo_servico.read(req, res);
});

/* PUT grupo de serviços */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o nome do grupo (obrigatório, até 50 caracteres, sem repetir). Exige a permissão 014.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { nome: 'Frete' } } */
    grupo_servico.update(req, res);
});

/* POST grupo de serviços */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um grupo de serviços (nome obrigatório, até 50 caracteres, sem repetir; data de cadastro = hoje). Exige a permissão 014.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { nome: 'Frete' } } */
    grupo_servico.create(req, res);
});

/* DELETE grupo(s) de serviços */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Compras'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários grupos (códigos separados por vírgula), tudo ou nada: se algum for usado em serviços, transações ou regras por grupos de serviços (CFOP, COFINS, ISSQN, contribuição previdenciária, comissão, liberação de venda), itens sem cadastro de cotações ou categorias da avaliação de fornecedores, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 014.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /grupo_servico/3,4</code>` */
    grupo_servico.delete(req, res);
});

module.exports = router;
