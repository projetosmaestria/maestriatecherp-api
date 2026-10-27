var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dre_modelo = require("../../controllers/financeiro/dre_modelo");

/* GET modelos de DRE */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os modelos de DRE cadastrados no banco _financeiro.<br><br>
        <b>Filtros disponíveis:</b> texto (código, nome ou descrição), ativo (S/N), data_inicial e data_final.<br><br>
        <b>Exemplo</b> — modelos ativos: <code>GET /dre_modelo?ativo=S</code>` */

    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos.', example: 100 } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON válido. Padrão: codigo desc.', example: '[{"campo":"nome","ordem":"asc"}]' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial de cadastro (AAAA-MM-DD).', example: '2026-01-01' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final de cadastro (AAAA-MM-DD).', example: '2026-12-31' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra por situação de ativo. Valores: S ou N.', example: 'S' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca textual em código, nome ou descrição.', example: 'Gerencial' } */
    dre_modelo.index(req, res);
});

/* GET modelo de DRE por ID */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna os dados completos do modelo de DRE e a listagem estruturada de seus blocos.` */
    dre_modelo.read(req, res);
});

/* PUT modelo de DRE */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Atualiza um modelo de DRE e sincroniza seus blocos, contas e fórmulas.<br><br>
        <b>Corpo da requisição:</b> nome, descricao, ativo (S/N), blocos (array).` */
    dre_modelo.update(req, res);
});

/* POST modelo de DRE */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cria um novo modelo de DRE e seus respectivos blocos, contas e fórmulas no banco _financeiro.<br><br>
        <b>Corpo da requisição:</b> nome (obrigatório), descricao (opcional), ativo (S/N), blocos (array).` */
    dre_modelo.create(req, res);
});

/* DELETE modelo de DRE */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Remove um ou mais modelos de DRE e seus respectivos blocos (via CASCADE).<br><br>
        <b>Exclusão em lote:</b> envie múltiplos códigos separados por vírgula em :id.` */
    dre_modelo.delete(req, res);
});

module.exports = router;
