var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var ambiente = require("../../controllers/geral/ambiente");

/* GET ambientes */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os ambientes (ambientes de uma obra, usados nos itens do orçamento e na produção), com o nome do setor do estoque.<br><br>
        <b>Exemplo</b>: <code>GET /ambiente?texto=sala&limit=20</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição (todas precisam aparecer) ou o código.', example: 'sala estar' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /ambiente/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'itens_orcamento' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    ambiente.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de ambientes.` */
    ambiente.filtros(req, res);
});

/* GET ambiente */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um ambiente com o setor do estoque.` */
    ambiente.read(req, res);
});

/* PUT ambiente */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o ambiente. Descrição obrigatória (até 100 caracteres, sem repetir); setor do estoque opcional (ativo). Exige a permissão 1015.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Sala de estar', setor_estoque_id: 2 } } */
    ambiente.update(req, res);
});

/* POST ambiente */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um ambiente. Descrição obrigatória (até 100 caracteres, sem repetir); setor do estoque opcional (ativo). Exige a permissão 1015.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { descricao: 'Sala de estar', setor_estoque_id: 2 } } */
    ambiente.create(req, res);
});

/* DELETE ambiente(s) */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários ambientes (códigos separados por vírgula), tudo ou nada: se algum estiver em itens de orçamento ou de produção, responde 409 com a lista em <code>bloqueados</code> e nada é excluído. Exige a permissão 1015.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /ambiente/3,4</code>` */
    ambiente.delete(req, res);
});

module.exports = router;
