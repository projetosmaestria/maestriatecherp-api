var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var lancamento = require("../../controllers/contabil/lancamento");

/* GET lançamentos contábeis (consulta por lançamento) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lista os lançamentos contábeis (principal.contabil_lote_mvto, um por linha, com a conta a débito e a crédito) das empresas liberadas ao usuário, com o lote, a competência, a situação, o título do pagar/receber da integração e a soma dos valores filtrados.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_lancamento?conta=152&data_inicial=2026-03-01&data_final=2026-03-31</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número do lançamento, do lote ou do título, valor (1.234,56), data (dd/mm/aaaa), competência (mm/aaaa) ou parte do histórico do lote, do complemento, do documento ou do nome/código contábil das contas.', example: '03/2026' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.', example: 1 } */
    /* #swagger.parameters['lote'] = { in: 'query', type: 'integer', description: 'Número do lote.' } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A = abertos; E = encerrados (o lançamento ou o lote).', example: 'A' } */
    /* #swagger.parameters['origem'] = { in: 'query', type: 'string', description: 'Origem do lote: M = manual; P = pagar; R = receber; I = arquivo retorno da imobiliária.', example: 'M' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Data do lançamento a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data do lançamento até (AAAA-MM-DD).' } */
    /* #swagger.parameters['conta'] = { in: 'query', type: 'integer', description: 'Conta (código do plano financeiro) a débito ou a crédito.' } */
    /* #swagger.parameters['valor_inicial'] = { in: 'query', type: 'number', description: 'Valor a partir de.' } */
    /* #swagger.parameters['valor_final'] = { in: 'query', type: 'number', description: 'Valor até.' } */
    /* #swagger.parameters['titulo_pagar'] = { in: 'query', type: 'integer', description: 'Código do título no contas a pagar.' } */
    /* #swagger.parameters['titulo_receber'] = { in: 'query', type: 'integer', description: 'Código do título no contas a receber.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Lançamentos escolhidos, separados por vírgula.' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_lancamento/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/lancamentos_contabeis).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total e a soma dos valores (contagem do filtro avançado).' } */
    /* #swagger.parameters['somente_lotes'] = { in: 'query', type: 'string', description: '1 = devolve só os lotes dos lançamentos filtrados (relatório de conferência, até 200).' } */
    lancamento.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado da listagem de lançamentos contábeis.` */
    lancamento.filtros(req, res);
});

/* GET prévia do lançamento */
router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Prévia da listagem: o lançamento, o lote (situação, origem, total), o título do pagar/receber da integração e os primeiros lançamentos do lote.` */
    lancamento.resumo(req, res);
});

/* GET um lançamento */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `O lançamento com o lote e os demais lançamentos do lote (até 50). 404 se não existir ou for de empresa não liberada ao usuário.` */
    lancamento.read(req, res);
});

/* PUT altera um lançamento */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera as contas, o valor, o histórico padrão e o complemento do lançamento, com as regras do lote: permissão 164.03 (e 164.06 nos lotes da integração), 409 se o lançamento, o lote ou a competência estiverem encerrados, 422 com a lista dos problemas. O total do lote é refeito e a alteração fica no histórico do lançamento e do lote.<br><br>
        <b>Exemplo</b>: <code>PUT /contabil_lancamento/15</code>` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { conta_debito: 152, conta_credito: 18, valor: 1250.5, historico_codigo: 3, complemento: 'Pagamento da fatura 1234' } } */
    lancamento.update(req, res);
});

module.exports = router;
