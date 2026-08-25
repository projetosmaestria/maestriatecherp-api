var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var mv_conta = require("../../controllers/financeiro/mv_conta");

/* GET Movimento de Contas */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os lançamentos de movimento de contas (tabela mv_conta — extrato/lançamentos bancários).<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND).<br><br>
            <b>Exemplo simples</b> — lançamentos de 2026: <code>GET /mv_conta?data_inicial=2026-01-01&data_final=2026-12-31</code><br>
            <b>Exemplo de busca textual</b> — por nome do histórico ou código exato: <code>GET /mv_conta?texto=tarifa</code>` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a data_mvto e ordem igual a asc. Padrão: codigo desc.', example: '[{campo:data_mvto,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre pelo campo nome. Se o texto terminar em aspas, vírgula, ponto, mais, menos ou asterisco e o restante for numérico, busca por código exato em vez de texto.', example: 'tarifa' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada ao campo data_cadastro.', example: '2026-01-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada ao campo data_cadastro.', example: '2026-12-31' } */
    mv_conta.index(req, res);
});

/* GET Movimento de Contas */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna um lançamento de movimento de contas pelo código.` */
    mv_conta.read(req, res);
});

/* PUT Movimento de Contas */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza um lançamento de movimento de contas existente.<br><br>
            Principais campos do body: <b>conta</b>, <b>data_mvto</b>, <b>credito_debito</b> (C ou D), <b>valor</b>, <b>historico</b>, <b>centro_custo</b>, <b>conciliado</b>, <b>data_conciliacao</b>, <b>id_projeto</b>, <b>id_atividade</b> e <b>competencia</b>.` */
    mv_conta.update(req, res);
});

/* POST Movimento de Contas */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um novo lançamento de movimento de contas.<br><br>
            Principais campos do body: <b>conta</b> (código da conta movimento), <b>data_mvto</b>, <b>credito_debito</b> (C ou D), <b>valor</b>, <b>historico</b>, <b>centro_custo</b>, <b>conciliado</b>, <b>data_conciliacao</b>, <b>id_projeto</b> e <b>id_atividade</b>. A data de cadastro é preenchida automaticamente com a data atual.` */
    mv_conta.create(req, res);
});

/* DELETE Movimento de Contas */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais lançamentos de movimento de contas. Aceita múltiplos códigos separados por vírgula no parâmetro id (ex.: 12,15,20).` */
    mv_conta.delete(req, res);
});

module.exports = router;