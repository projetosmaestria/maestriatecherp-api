var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cest = require("../../controllers/geral/tabela_cest");

/* GET tabela CEST */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista a tabela CEST (pares CEST + NCM da substituição tributária), em ordem de CEST e NCM. Exige a permissão 473.01.<br><br>
        <b>Exemplo</b>: <code>GET /tabela_cest?texto=01.001</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Palavras da descrição, ou o início do CEST (com ou sem pontos) ou da NCM.', example: '0100100' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /tabela_cest/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'produtos,repetidos' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;ncm&quot;,&quot;ordem&quot;:&quot;asc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    cest.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado da tabela CEST.` */
    cest.filtros(req, res);
});

router.get('/classificacoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca nas classificações fiscais (NCM ou descrição) para preencher a NCM do item.` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', example: '3815' } */
    cest.classificacoes(req, res);
});

/* GET item da tabela CEST */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna o item da tabela CEST, com os produtos que usam o código e as outras linhas com o mesmo código.` */
    cest.read(req, res);
});

/* PUT item da tabela CEST */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Altera o item. O par CEST + NCM não se repete; o CEST só pode ser trocado se não for a única linha de um CEST usado em produtos. Exige a permissão 473.03.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { cest: '01.001.00', ncm: '38151210', descricao: 'Catalisadores em colmeia cerâmica ou metálica' } } */
    cest.update(req, res);
});

/* POST item da tabela CEST */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cadastra um par CEST + NCM (CEST com 7 dígitos; NCM de 2 a 8 dígitos, opcional), sem repetir. Exige a permissão 473.02.` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { cest: '01.001.00', ncm: '38151210', descricao: 'Catalisadores em colmeia cerâmica ou metálica' } } */
    cest.create(req, res);
});

/* DELETE item(ns) da tabela CEST */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Geral'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários itens (códigos separados por vírgula), tudo ou nada: se um CEST usado em produtos ficaria sem nenhuma linha na tabela, responde 409 com a lista em bloqueados e nada é excluído. Exige a permissão 473.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /tabela_cest/3,4</code>` */
    cest.delete(req, res);
});

module.exports = router;
