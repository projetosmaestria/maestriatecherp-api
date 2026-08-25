var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cheque_receber = require("../../controllers/financeiro/cheque_receber");

/* GET Cheque receber */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os cheques a receber cadastrados (tabela cheques).<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND).<br><br>
            <b>Exemplo simples</b> — cheques da filial 1: <code>GET /cheque_receber?filial=1</code><br>
            <b>Exemplo combinando filtros</b> — cheques vencendo em julho/2026: <code>GET /cheque_receber?data_inicial=2026-07-01&data_final=2026-07-31</code><br>
            <b>Exemplo de busca textual</b> — por nome ou código exato: <code>GET /cheque_receber?texto=joao</code><br><br>
            Cada cheque retornado inclui os dados do <b>cliente</b> e da <b>série</b> vinculados.` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a vencimento e ordem igual a asc. Padrão: codigo desc.', example: '[{campo:vencimento,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre pelo campo nome. Se o texto terminar em aspas, vírgula, ponto, mais, menos ou asterisco, busca por código exato em vez de texto.', example: 'joao' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada ao campo vencimento.', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada ao campo vencimento.', example: '2026-07-31' } */
        /* #swagger.parameters['data_pgto'] = { in: 'query', type: 'string', format: 'date', description: 'Filtra por igualdade exata na data de pagamento do cheque.', example: '2026-07-10' } */
        /* #swagger.parameters['valor_pago'] = { in: 'query', type: 'number', description: 'Filtra por igualdade exata no valor pago.', example: 150.5 } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial/empresa.', example: 1 } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Código do projeto (id_projeto).', example: 3 } */
        /* #swagger.parameters['agrup_destino'] = { in: 'query', type: 'integer', description: 'Código de agrupamento de destino.' } */
        /* #swagger.parameters['cartorio'] = { in: 'query', type: 'string', description: 'Filtra cheques marcados como enviados a cartório.', example: 'S' } */
        /* #swagger.parameters['caucao'] = { in: 'query', type: 'string', description: 'Filtra cheques marcados como caução.', example: 'S' } */
    cheque_receber.index(req, res);
});

/* GET Cheques receber */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna um cheque a receber pelo código, incluindo os dados da <b>série</b> vinculada.` */
    cheque_receber.read(req, res);
});

/* PUT Cheque receber */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza um cheque a receber existente.<br><br>
            Principais campos do body: <b>cliente</b>, <b>num_cheque</b>, <b>banco</b>, <b>agencia</b>, <b>conta</b>, <b>vencimento</b>, <b>valor</b>, <b>data_baixa</b> e <b>situacao</b>.` */
    cheque_receber.update(req, res);
});

/* POST Cheque receber */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um novo cheque a receber.<br><br>
            Principais campos do body: <b>cliente</b>, <b>num_cheque</b>, <b>banco</b>, <b>agencia</b>, <b>conta</b>, <b>vencimento</b>, <b>valor</b> e <b>situacao</b>. A data de cadastro é preenchida automaticamente com a data atual.` */
    cheque_receber.create(req, res);
});

/* DELETE Cheque receber */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais cheques a receber. Aceita múltiplos códigos separados por vírgula no parâmetro id (ex.: 12,15,20).` */
    cheque_receber.delete(req, res);
});

module.exports = router;
