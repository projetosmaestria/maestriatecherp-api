var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var sistema = require("../../controllers/financeiro/sistema_folha");

/* GET sistemas de folha */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os sistemas de folha de pagamento (usados nas referências dos vencimentos/descontos e na importação da planilha de holerites), pela descrição. Cada um traz o <code>layout</code> de importação reconhecido pelo desktop (dominio, pholha, questor ou null).<br><br>
        <b>Exemplo</b>: <code>GET /sistema_folha?texto=pholha</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição (todas precisam aparecer) ou o código.', example: 'pholha' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /sistema_folha/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'vencimentos' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    sistema.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de sistemas de folha.` */
    sistema.filtros(req, res);
});

/* GET sistema de folha */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um sistema de folha, com o layout de importação e quantos vencimentos/descontos têm código nele.` */
    sistema.read(req, res);
});

/* PUT sistema de folha */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o sistema. Descrição obrigatória, até 200 caracteres e sem repetir. Exige a permissão 139.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'PHOLHA' } } */
    sistema.update(req, res);
});

/* POST sistema de folha */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um sistema de folha. Descrição obrigatória, até 200 caracteres e sem repetir. Exige a permissão 139.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'PHOLHA' } } */
    sistema.create(req, res);
});

/* DELETE sistema(s) de folha */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários sistemas (códigos separados por vírgula), tudo ou nada: se algum tiver códigos ligados nos vencimentos/descontos, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 139.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /sistema_folha/3,4</code>` */
    sistema.delete(req, res);
});

module.exports = router;
