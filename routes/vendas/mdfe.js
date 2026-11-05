var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var mdfe = require("../../controllers/vendas/mdfe");

/* GET MDF-e (consulta) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Consulta de MDF-e, só das empresas liberadas ao usuário. Mais recentes primeiro.<br><br>
        <b>Exemplo</b>: <code>GET /mdfe?filial=1&data_inicial=2023-01-01&situacoes=A,E&texto=120</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', example: 1 } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Emissão a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Emissão até (AAAA-MM-DD).' } */
    /* #swagger.parameters['transacao'] = { in: 'query', type: 'string', description: 'Empresa e transação no formato filial-código.', example: '1-33' } */
    /* #swagger.parameters['serie'] = { in: 'query', type: 'integer', description: 'Código da série.' } */
    /* #swagger.parameters['cancelada'] = { in: 'query', type: 'string', description: 'S ou N.' } */
    /* #swagger.parameters['situacoes'] = { in: 'query', type: 'string', description: 'Situações separadas por vírgula: N, P, T, R, A, E, D, C.', example: 'A,E' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número, chave de acesso (com ou sem máscara) ou placa; vale junto com os demais filtros.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /mdfe/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas extras da grid (devolvidas como col_<chave>).', example: 'chave,condutores' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação em JSON: [{"campo":"data_emissao","ordem":"desc"}].' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Padrão 100; -1 para todos.', example: 100 } */
    mdfe.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores, opções e filtros prontos do filtro avançado da consulta de MDF-e.` */
    mdfe.filtros(req, res);
});

/* GET opções dos filtros rápidos */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas do usuário, séries de MDF-e (modelo 58), transações usadas em MDF-e e situações.` */
    mdfe.opcoes(req, res);
});

/* GET XML do MDF-e */
router.get('/:id/xml', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Arquivo XML guardado do MDF-e (autorizado, encerrado, cancelado ou denegado). ?tipo=cancelamento devolve o XML do cancelamento. Exige 033.20 (403 com o caminho); sem XML guardado, 422.` */
    mdfe.xml(req, res);
});

/* GET MDF-e completo */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `MDF-e com transmissão, transporte, percurso, veículo, reboque, carga, condutores, CIOT, notas referenciadas, seguros e observações.` */
    mdfe.read(req, res);
});

/* DELETE MDF-e */
router.delete('/:id', verificarjwt, async (req, res) => {
    /* #swagger.tags = ['Vendas'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Exclui um ou vários MDF-e (códigos separados por vírgula), tudo ou nada: só não transmitidos ou rejeitados e sem protocolo na SEFAZ; os demais respondem 409 com a lista em <code>bloqueados</code>. Apaga junto condutores, CIOT, notas, trajeto, seguros e XML. Exige 033.04 e 033.09.` */
    mdfe.delete(req, res);
});

module.exports = router;
