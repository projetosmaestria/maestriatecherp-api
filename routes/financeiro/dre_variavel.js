var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dre_variavel = require("../../controllers/financeiro/dre_variavel");

/* GET variáveis do DRE */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as variáveis do DRE cadastradas no banco _financeiro.<br><br>
        <b>Filtros disponíveis:</b> texto (código, nome ou identificador), ativo (S/N), data_inicial e data_final.<br><br>
        <b>Exemplo</b> — variáveis ativas: <code>GET /dre_variavel?ativo=S</code>` */

    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos.', example: 100 } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON válido. Padrão: codigo desc.', example: '[{"campo":"nome","ordem":"asc"}]' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial de cadastro (AAAA-MM-DD).', example: '2026-01-01' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final de cadastro (AAAA-MM-DD).', example: '2026-12-31' } */
    /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra por situação de ativo. Valores: S ou N.', example: 'S' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca textual em código, nome ou identificador.', example: 'cmv' } */
    dre_variavel.index(req, res);
});

/* GET cálculo do CMV para o DRE */
router.get('/cmv', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Calcula o Custo Médio de Venda (CMV) para o DRE com base nas notas emitidas no período (mês e ano), filtrando transações com total_result = 'S' e multiplicando quantidade x custo_medio em mvto_produtos.<br><br>
        <b>Filtros disponíveis:</b> mes, ano, filial, centro_custo.` */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'string', required: true, description: 'Mês de competência (1-12 ou 01-12).', example: '09' } */
    /* #swagger.parameters['ano'] = { in: 'query', type: 'string', required: true, description: 'Ano de competência (AAAA).', example: '2026' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial.', example: 1 } */
    /* #swagger.parameters['centro_custo'] = { in: 'query', type: 'string', description: 'Código ou lista de centros de custo separados por vírgula.', example: '1,2' } */
    /* #swagger.parameters['todos_planos'] = { in: 'query', type: 'string', description: 'Se S, ignora o filtro total_result = S buscando todas as transações de venda.', example: 'S' } */
    dre_variavel.calcularCmv(req, res);
});

/* GET variável do DRE por ID */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Retorna os detalhes de uma variável do DRE pelo código.` */
    dre_variavel.read(req, res);
});

/* PUT variável do DRE */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Atualiza os dados de uma variável do DRE existente.<br><br>
        <b>Corpo da requisição:</b> nome, identificador, descricao, ativo (S/N).` */
    dre_variavel.update(req, res);
});

/* POST variável do DRE */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Cria uma nova variável do DRE.<br><br>
        <b>Corpo da requisição:</b> nome (obrigatório), identificador (obrigatório), descricao (opcional), ativo (S/N).` */
    dre_variavel.create(req, res);
});

/* DELETE variável do DRE */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Remove uma ou mais variáveis do DRE.<br><br>
        <b>Exclusão em lote:</b> envie múltiplos códigos separados por vírgula em :id.` */
    dre_variavel.delete(req, res);
});

module.exports = router;
