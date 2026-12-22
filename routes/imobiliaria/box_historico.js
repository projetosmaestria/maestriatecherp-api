var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var historico = require("../../controllers/imobiliaria/box_historico");

/* GET histórico de boxes */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista o histórico dos boxes do Shopping (cadastro, locação, extras, faturamento e boletos), com os locatários atuais do box em cada empresa liberada ao usuário.<br><br>
        <b>Exemplo</b>: <code>GET /box_historico?tipo=L&inicio=2026-01-01&fim=2026-12-31</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Box, texto do histórico, locatário atual ou usuário.' } */
    /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'Tipos separados por vírgula: B (boleto), C (cadastro), E (extra), F (faturamento), L (locação), O (outro). Vazio = todos.', example: 'L' } */
    /* #swagger.parameters['inicio'] = { in: 'query', type: 'string', description: 'Data a partir de (AAAA-MM-DD).', example: '2026-01-01' } */
    /* #swagger.parameters['fim'] = { in: 'query', type: 'string', description: 'Data até (AAAA-MM-DD).', example: '2026-12-31' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa do box.' } */
    /* #swagger.parameters['box'] = { in: 'query', type: 'integer', description: 'Código do box.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /box_historico/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 para devolver só a contagem.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{&quot;campo&quot;:&quot;data&quot;,&quot;ordem&quot;:&quot;desc&quot;}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    historico.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado do histórico de boxes.` */
    historico.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Shopping'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas ao usuário (filtro da listagem).` */
    historico.opcoes(req, res);
});

module.exports = router;
