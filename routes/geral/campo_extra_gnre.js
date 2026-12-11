var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var campo = require("../../controllers/geral/campo_extra_gnre");

/* GET campos extras GNRe */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os campos extras GNRe (campo extra exigido pela UF na guia GNRe, ligado a uma receita).<br><br>
        <b>Exemplo</b>: <code>GET /campo_extra_gnre?uf=PR&tipo=CHAVE_NFE</code>` */
    /* #swagger.parameters['uf'] = { in: 'query', type: 'string', description: 'Só os campos da UF.', example: 'PR' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'Só os campos do tipo (CHAVE_NFE, DATA_EMISSAO, DATA_DESPACHO_ADUANEIRO, INFORMACAO_COMPLEMENTAR ou OBSERVACAO).', example: 'CHAVE_NFE' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras na descrição, no código ou na receita (todas precisam aparecer), ou o código interno.', example: 'chave' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /campo_extra_gnre/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'documentos' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;descricao&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    campo.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da listagem de campos extras GNRe.` */
    campo.filtros(req, res);
});

/* GET campo extra GNRe */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna um campo extra GNRe.` */
    campo.read(req, res);
});

/* PUT campo extra GNRe */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o campo extra GNRe. UF, receita e código (até 10), descrição (até 200) e tipo obrigatórios; o código não se repete na mesma UF e receita. Exige a permissão 702.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { uf: 'PR', receita: '100099', codigo_gnre: '107', descricao: 'CHAVE DE ACESSO DA NF-E', tipo: 'CHAVE_NFE' } } */
    campo.update(req, res);
});

/* POST campo extra GNRe */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um campo extra GNRe. UF, receita e código (até 10), descrição (até 200) e tipo obrigatórios; o código não se repete na mesma UF e receita. Exige a permissão 702.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { uf: 'PR', receita: '100099', codigo_gnre: '107', descricao: 'CHAVE DE ACESSO DA NF-E', tipo: 'CHAVE_NFE' } } */
    campo.create(req, res);
});

/* DELETE campo(s) extra(s) GNRe */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários campos extras (códigos internos separados por vírgula), tudo ou nada: se algum estiver em documentos GNRe (que o banco apagaria em cascata), responde 409 com a lista em <code>bloqueados</code>. Exige a permissão 702.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /campo_extra_gnre/3,4</code>` */
    campo.delete(req, res);
});

module.exports = router;
