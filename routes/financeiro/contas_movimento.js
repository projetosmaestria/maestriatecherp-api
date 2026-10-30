var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var contas_movimento = require("../../controllers/financeiro/contas_movimento");

/* GET Contas Movimento */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista as contas de movimento cadastradas (tabela ct_mvto — contas bancárias, caixas, etc.).<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND).<br><br>
            <b>Exemplo simples</b> — contas ativas da filial 1: <code>GET /contas_movimento?filial=1&ativa=S</code><br>
            <b>Exemplo combinando filtros</b> — contas bancárias, excluindo transição: <code>GET /contas_movimento?tipo_conta=B&tipo_conta__nin=T</code><br>
            <b>Exemplo de busca textual</b> — por nome ou código exato: <code>GET /contas_movimento?texto=caixa</code><br><br>
            Cada conta retornada inclui um bloco <b>movimentos</b> calculado a partir dos lançamentos de mv_conta: saldo_anterior (saldo conciliado até o dia anterior a data_inicial), entradas e saídas conciliadas no período entre data_inicial e data_final, e saldo (saldo_anterior + entradas − saídas). Ao calcular esses saldos, contas cujo tipo_conta esteja em tipo_conta__nin são excluídas do cálculo.` */

        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 100. Use -1 para trazer todos, sem paginar.', example: 100 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido (chaves e valores entre aspas duplas). Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a nome e ordem igual a asc. Padrão: codigo desc.', example: '[{campo:nome,ordem:asc}]' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca livre pelo campo nome. Se o texto terminar em aspas, vírgula, ponto, mais, menos ou asterisco, busca por código exato em vez de texto.', example: 'caixa' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Código da filial/empresa.', example: 1 } */
        /* #swagger.parameters['ativa'] = { in: 'query', type: 'string', description: 'Filtra pela situação de ativação da conta (S ou N).', example: 'S' } */
        /* #swagger.parameters['tipo_conta'] = { in: 'query', type: 'string', description: 'Filtra pelo(s) tipo(s) de conta: B (Bancária), C (Caixa), F (Financeiro) ou T (Transição). Aceita um valor único ou vários separados por vírgula.', example: 'B,C' } */
        /* #swagger.parameters['tipo_conta__nin'] = { in: 'query', type: 'string', description: 'Exclui da listagem (e do cálculo de saldos) o(s) tipo(s) de conta informado(s). Aceita um valor único ou vários separados por vírgula.', example: 'T' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do período usado para calcular saldo_anterior, entradas e saídas de cada conta no bloco movimentos.', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do período usado para calcular entradas e saídas de cada conta no bloco movimentos.', example: '2026-07-31' } */
    contas_movimento.index(req, res);
});

/* GET Contas Movimento */
router.get('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Retorna uma conta de movimento pelo código, incluindo os dados da <b>filial</b> e do <b>banco</b> vinculados, e um bloco <b>movimentos</b> com o saldo anterior (conciliado até hoje) e as entradas/saídas lançadas no mês corrente, além do saldo atual resultante.` */
    contas_movimento.read(req, res);
});

/* Cartões da conta com os dados da Conciliadora */
router.get('/:id/cartoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os cartões da conta (ct_cartao) com integrar_conciliadora, produto_conciliadora_id e meio_captura_conciliadora_id.` */
    contas_movimento.cartoes(req, res);
});
router.put('/:id/cartoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Grava os dados da Conciliadora dos cartões da conta (permissão 122.03). Corpo: <code>{ cartoes: [{ codigo, integrar_conciliadora (S/N), produto_conciliadora_id, meio_captura_conciliadora_id }] }</code>. Integrar exige produto e meio de captura; responde 422 com a lista dos problemas.` */
    contas_movimento.salvarCartoes(req, res);
});

/* PUT Contas Movimento */
router.put('/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Atualiza uma conta de movimento existente.<br><br>
            Principais campos do body: <b>filial</b>, <b>nome</b>, <b>banco</b>, <b>agencia</b>, <b>conta</b>, <b>titular</b>, <b>tipo_conta</b> (B, C, F ou T), <b>saldo_sistema</b>, <b>saldo_conciliado</b> e <b>ativa</b>.<br>Conciliadora (opcionais, 0 = sem vínculo): <b>fornecedor_conciliadora_id</b>, <b>plano_financeiro_conciliadora_id</b>, <b>centro_custo_conciliadora_id</b>, <b>tipo_pagamento_conciliadora_id</b>, <b>plano_antecipacao_conciliadora_id</b> e <b>centro_antecipacao_conciliadora_id</b>.` */
    contas_movimento.update(req, res);
});

/* POST Contas Movimento */
router.post('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Cria uma nova conta de movimento.<br><br>
            Principais campos do body: <b>filial</b>, <b>nome</b>, <b>banco</b>, <b>agencia</b>, <b>conta</b>, <b>titular</b>, <b>tipo_conta</b> (B = Bancária, C = Caixa, F = Financeiro, T = Transição), <b>saldo_sistema</b> e <b>saldo_conciliado</b>. A data de cadastro é preenchida automaticamente com a data atual.` */
    contas_movimento.create(req, res);
});

/* DELETE Contas Movimento */
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove uma ou mais contas de movimento. Aceita múltiplos códigos separados por vírgula no parâmetro id (ex.: 12,15,20).` */
    contas_movimento.delete(req, res);
});

/* POST Open Finance Contas Movimento */
router.post('/:id/open_finance', verificarjwt, (req, res) => {
    contas_movimento.openFinance(req, res);
});

router.post('/open_finance/:id', verificarjwt, (req, res) => {
    contas_movimento.openFinance(req, res);
});

/* POST Confirmar Open Finance Contas Movimento */
router.post('/:id/confirmar_open_finance', verificarjwt, (req, res) => {
    contas_movimento.confirmarOpenFinance(req, res);
});

router.post('/confirmar_open_finance/:id', verificarjwt, (req, res) => {
    contas_movimento.confirmarOpenFinance(req, res);
});

module.exports = router;