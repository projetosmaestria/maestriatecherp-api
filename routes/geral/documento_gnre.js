var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var documento = require("../../controllers/geral/documento_gnre");

/* GET documentos GNRe */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os documentos GNRe (documento de origem informado na guia, por UF e receita), em ordem de UF, receita e código. Exige a permissão 701.01.<br><br>
        <b>Exemplo</b>: <code>GET /documento_gnre?uf=PR&texto=nota</code>` */
    /* #swagger.parameters['uf'] = { in: 'query', type: 'string', description: 'Só os documentos da UF.', example: 'PR' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição, do código ou da receita; ou o código interno.', example: 'nota' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /documento_gnre/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'campo_extra,guias' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    documento.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da listagem de documentos GNRe.` */
    documento.filtros(req, res);
});

router.get('/campos_extras', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos extras GNRe de uma UF (o documento só aceita campo extra da mesma UF).` */
    /* #swagger.parameters['uf'] = { in: 'query', type: 'string', example: 'PR' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: 'chave' } */
    documento.camposExtras(req, res);
});

/* GET documento GNRe */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o documento GNRe com o campo extra e o uso em guias e parâmetros GNRe por estado.` */
    documento.read(req, res);
});

/* PUT documento GNRe */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o documento GNRe. O código não se repete na mesma UF e receita; o campo extra precisa ser da mesma UF. Exige a permissão 701.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { uf: 'PR', receita: '100102', codigo_gnre: '10', descricao: 'NOTA FISCAL', tipo_documento: 'NUMERO_NOTA_FISCAL', campo_extra_id: '18' } } */
    documento.update(req, res);
});

/* POST documento GNRe */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um documento GNRe. Exige a permissão 701.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { uf: 'PR', receita: '100102', codigo_gnre: '22', descricao: 'CHAVE DA NFE', tipo_documento: 'CHAVE_NFE', campo_extra_id: '' } } */
    documento.create(req, res);
});

/* DELETE documento(s) GNRe */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários documentos (códigos separados por vírgula), tudo ou nada: se algum estiver em guias GNRe ou nos parâmetros GNRe por estado, responde 409 com a lista em bloqueados e nada é excluído. Exige a permissão 701.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /documento_gnre/3,4</code>` */
    documento.delete(req, res);
});

module.exports = router;
