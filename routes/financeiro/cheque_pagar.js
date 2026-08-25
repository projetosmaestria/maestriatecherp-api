var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var cheque_pagar = require("../../controllers/financeiro/cheque_pagar");

/* GET Cheque Pagar */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os cheques a pagar (tabela cheque_pagar), já com o fornecedor e a conta de movimento associados embutidos em cada registro.<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND). Este endpoint não pagina — retorna sempre a lista completa que atende aos filtros, ordenada por vencimento (crescente).<br><br>
            <b>Exemplo simples</b> — cheques da filial 1: <code>GET /cheque_pagar?filial=1</code><br>
            <b>Exemplo combinando filtros</b> — cheques com vencimento em julho/2026: <code>GET /cheque_pagar?data_inicial=2026-07-01&data_final=2026-07-31</code><br>
            <b>Exemplo de busca textual</b> — por nome: <code>GET /cheque_pagar?texto=Fornecedor</code>` */

        /* #swagger.parameters['data_pgto'] = { in: 'query', type: 'string', description: 'Data(s) de pagamento (AAAA-MM-DD). Aceita uma lista separada por vírgula para filtrar por qualquer uma delas.', example: '2026-07-10,2026-07-15' } */
        /* #swagger.parameters['valor_pago'] = { in: 'query', type: 'number', description: 'Filtra pelo valor pago exato.', example: 1500.00 } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial/empresa.', example: 1 } */
        /* #swagger.parameters['projeto'] = { in: 'query', type: 'integer', description: 'Código do projeto (id_projeto).', example: 3 } */
        /* #swagger.parameters['agrup_destino'] = { in: 'query', type: 'integer', description: 'Código de agrupamento de destino.' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo de vencimento (AAAA-MM-DD).', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo de vencimento (AAAA-MM-DD).', example: '2026-07-31' } */
        /* #swagger.parameters['vencimento__ne'] = { in: 'query', type: 'string', description: 'Data(s) de vencimento a excluir do resultado (AAAA-MM-DD), separadas por vírgula.', example: '2026-07-20' } */
        /* #swagger.parameters['data_baixa'] = { in: 'query', type: 'string', description: 'Data(s) de baixa (AAAA-MM-DD), separadas por vírgula.', example: '2026-07-05' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre pelo nome do cheque. Termine o texto com vírgula, ponto, mais, menos, asterisco ou aspas para buscar por código exato em vez de texto.', example: 'Fornecedor XYZ' } */
    cheque_pagar.index(req, res);
});

/* GET Cheques Pagar */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna um cheque a pagar específico pelo código, com o fornecedor associado embutido no resultado.` */
    cheque_pagar.read(req, res);
});

/* PUT Cheque Pagar */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza os campos informados no corpo da requisição para o cheque a pagar identificado por :id (tabela cheque_pagar). Os campos aceitos correspondem às colunas do model (ex.: vencimento, valor_pago, data_pgto, data_baixa, fornecedor, conta, filial, id_projeto, agrup_destino).` */
    cheque_pagar.update(req, res);
});

/* POST Cheque Pagar */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria um novo cheque a pagar (tabela cheque_pagar). A data de cadastro é preenchida automaticamente com a data atual — não é necessário enviá-la no corpo.` */
    cheque_pagar.create(req, res);
});

/* DELETE Cheque Pagar */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um ou mais cheques a pagar. Aceita uma lista de códigos separados por vírgula em :id para remoção em lote.<br><br>
            <b>Exemplo</b>: <code>DELETE /cheque_pagar/12,13,14</code>` */
    cheque_pagar.delete(req, res);
});

module.exports = router;
