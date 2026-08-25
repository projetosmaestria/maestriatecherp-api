var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var forma_pagamento = require("../../controllers/financeiro/forma_pagamento");

/* GET formas de pagamento */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as formas de pagamento cadastradas (tabela cad_fpgt).<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND).<br><br>
            <b>Exemplo simples</b> — formas de pagamento ativas: <code>GET /forma_pagamento?ativo=S</code><br>
            <b>Exemplo de busca textual</b> — por código ou descrição: <code>GET /forma_pagamento?texto=boleto</code><br><br>
            Cada registro retornado inclui a lista de <b>taxas</b> por tipo de recebimento/filial vinculadas à forma de pagamento.` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a descricao e ordem igual a asc. Padrão: codigo desc.', example: '[{campo:descricao,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca por código exato ou por trecho da descrição (LIKE).', example: 'boleto' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada ao campo data_cadastro.', example: '2026-01-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada ao campo data_cadastro.', example: '2026-12-31' } */
        /* #swagger.parameters['ativo'] = { in: 'query', type: 'string', description: 'Filtra pela situação de ativação (S ou N).', example: 'S' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'string', description: 'Código do cliente. Quando informado, retorna apenas as formas de pagamento vinculadas a este cliente na tabela de formas de pagamento por cliente; se o cliente não tiver nenhuma forma específica vinculada, o filtro é ignorado e a listagem completa é retornada.', example: 340 } */
	forma_pagamento.index(req, res);
});

/* GET forma de pagamento */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna os dados de uma forma de pagamento pelo código, incluindo a lista de <b>taxas</b> cadastradas por tipo de recebimento e filial.` */
	forma_pagamento.read(req, res);
});

/* PUT forma de pagamento */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza uma forma de pagamento existente.<br><br>
            Principais campos do body: <b>descricao</b>, <b>desconto</b>, <b>acrescimo</b>, <b>desc_maximo</b>, <b>num_parcelas</b>, <b>intervalo</b>, <b>dias_entrada</b>, <b>ativo</b> e, opcionalmente, <b>taxas</b> (array com as taxas por tipo de recebimento/filial — substitui integralmente as taxas anteriores). A atualização só é aplicada se o prazo médio calculado a partir de dias_entrada, num_parcelas e intervalo for válido.` */
	forma_pagamento.update(req, res);
});

/* POST forma de pagamento */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria uma nova forma de pagamento.<br><br>
            Principais campos do body: <b>descricao</b>, <b>desconto</b>, <b>acrescimo</b>, <b>desc_maximo</b>, <b>num_parcelas</b>, <b>intervalo</b>, <b>dias_entrada</b>, <b>ativo</b> e, opcionalmente, <b>taxas</b> (array com objetos contendo tipo_rec, taxa e a filial correspondente). A data de cadastro é preenchida automaticamente com a data atual.` */
	forma_pagamento.create(req, res);
});

/* DELETE forma de pagamento */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove uma ou mais formas de pagamento, junto com suas taxas por tipo de recebimento. Aceita múltiplos códigos separados por vírgula no parâmetro id (ex.: 12,15,20).` */
	forma_pagamento.delete(req, res);
});

module.exports = router;
