var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var conciliacoes = require("../../controllers/financeiro/conciliacoes");

// Rota para listar conciliações
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Lista os lançamentos de movimentação bancária (tabela mv_conta, banco financeiro) usados na tela de conciliação, já com o nome da conta, do plano financeiro, do centro de custo e do cliente/fornecedor relacionados embutidos em cada registro. Consulta feita via SQL direto (não usa o helper padrão de listagem).<br><br>
            <b>Como funciona a busca:</b> todos os filtros abaixo são opcionais e combináveis (AND). Por padrão só traz lançamentos ainda não conciliados.<br><br>
            <b>Exemplo simples</b> — lançamentos não conciliados da conta 5: <code>GET /conciliacoes?conta_id=5</code><br>
            <b>Exemplo combinando filtros</b> — recebimentos conciliados em julho/2026, com saldo anterior calculado: <code>GET /conciliacoes?conciliado=S&origem=R&data_inicial=2026-07-01&data_final=2026-07-31&calcular_saldo_anterior=S</code><br>
            <b>Exemplo de busca textual</b> — por código, documento ou nome: <code>GET /conciliacoes?qtxt=12345</code>` */

        /* #swagger.parameters['qtxt'] = { in: 'query', type: 'string', description: 'Busca livre (LIKE) pelo código do lançamento, documento do título, nome do cliente/fornecedor ou nome da conta.', example: '12345' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data inicial do intervalo (AAAA-MM-DD), aplicada à data de conciliação (DATA_CONCILIACAO).', example: '2026-07-01' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data final do intervalo (AAAA-MM-DD), aplicada à data de conciliação (DATA_CONCILIACAO).', example: '2026-07-31' } */
        /* #swagger.parameters['conciliado'] = { in: 'query', type: 'string', description: 'Filtra pela situação de conciliação. Valores aceitos: N (padrão — ainda não conciliados), S (já conciliados, com data de conciliação válida), ou vazio/todos para não filtrar.', example: 'N' } */
        /* #swagger.parameters['origem'] = { in: 'query', type: 'string', description: 'Filtra pela origem do lançamento. Valores aceitos: todas (padrão), R (recebimento, vinculado a contas a receber), P (pagamento, vinculado a contas a pagar).', example: 'R' } */
        /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'Filtra pela natureza do lançamento. Valores aceitos: C (crédito) ou R (usado para filtrar débito — mapeado internamente para CREDITO_DEBITO = D).', example: 'C' } */
        /* #swagger.parameters['conta_id'] = { in: 'query', type: 'string', description: 'Código(s) da conta de movimento (CONTA), separados por vírgula para filtrar mais de uma.', example: '5,6' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular (paginação). Padrão: 0.', example: 0 } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade máxima de registros retornados. Padrão: 10.', example: 10 } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Ordenação, em JSON válido. Envie um array com um objeto contendo campo e ordem, por exemplo campo igual a MC.DATA_MVTO e ordem igual a asc. Padrão: MC.DATA_CONCILIACAO, MC.DATA_MVTO, MC.CODIGO (todos asc).', example: '[{campo:MC.DATA_MVTO,ordem:asc}]' } */
        /* #swagger.parameters['calcular_saldo_anterior'] = { in: 'query', type: 'string', description: 'Use o valor S (maiúsculo) para calcular e retornar em saldo_anterior o saldo acumulado de lançamentos já conciliados anteriores a data_inicial. Só tem efeito quando conciliado=S também é informado.', example: 'S' } */
    conciliacoes.index(req, res);
});

router.put('/conciliar/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Concilia o lançamento de movimentação bancária (mv_conta) identificado por :id: grava a data de conciliação informada e marca CONCILIADO = 'S' (ou o valor enviado em conciliacao).<br><br>
            O código do lançamento é extraído da própria URL (:id), não é lido de req.params.` */
        /* #swagger.parameters['data_conciliacao'] = { in: 'body', type: 'string', format: 'date', required: true, description: 'Data em que o lançamento foi conciliado (AAAA-MM-DD). Obrigatório — sem ele a API retorna 400.', example: '2026-07-15' } */
        /* #swagger.parameters['conciliacao'] = { in: 'body', type: 'string', description: 'Valor gravado no campo CONCILIADO. Padrão: S.', example: 'S' } */
    conciliacoes.conciliar(req, res); // Isso chama a função que corrigimos acima
});

router.put('/desconciliar/:id', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Desfaz a conciliação do lançamento de movimentação bancária (mv_conta) identificado por :id: zera a data de conciliação (0000-00-00) e marca CONCILIADO = 'N'. Não exige nenhum campo no corpo da requisição — o campo desconciliar do body, se enviado, não é utilizado na lógica atual.` */
    conciliacoes.desconciliar(req, res); // Isso chama a função que corrigimos acima
});

// Rota para deletar (se necessário)
router.delete('/:id', verificarjwt, async (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Remove um lançamento de movimentação (mv_conta) pelo código informado em :id.<br><br>
            <b>Atenção:</b> no código atual, controllers/financeiro/conciliacoes.js não exporta uma função delete — esta rota chama um método inexistente e hoje resulta em erro 500 ao ser acionada.` */
    conciliacoes.delete(req, res);
});

// Rotas de conciliação via arquivo OFX
router.post('/importar_ofx', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Importa arquivo OFX, persiste os dados no banco e realiza a conciliação comparativa com os títulos a pagar e a receber.` */
    conciliacoes.importarOfx(req, res);
});

router.get('/ofx/lista', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista os extratos OFX já importados no sistema.` */
    conciliacoes.listarOfx(req, res);
});

router.get('/ofx/titulos_abertos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Busca títulos abertos (a pagar ou a receber) para vinculação manual a lançamentos OFX.` */
    conciliacoes.buscarTitulosAbertos(req, res);
});

router.post('/ofx/conciliar_lote', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Realiza a conciliação em lote dos lançamentos do extrato OFX informados, ignorando e protegendo os que já estão conciliados.` */
    conciliacoes.conciliarLoteOfx(req, res);
});

router.post('/ofx/desvincular', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Registra a desvinculação entre lançamento bancário do OFX e título do sistema para que não voltem a ser vinculados automaticamente.` */
    conciliacoes.desvincularOfx(req, res);
});

router.get('/ofx/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Consulta os detalhes e conciliação de um extrato OFX previamente importado.` */
    conciliacoes.obterOfx(req, res);
});

router.post('/open_finance/sincronizar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Executa manualmente a sincronização de extratos bancários via Open Finance para as contas habilitadas.` */
    conciliacoes.sincronizarOpenFinance(req, res);
});

router.get('/open_finance/contas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Financeiro'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Lista as contas bancárias habilitadas no Open Finance com a quantidade de lançamentos pendentes de cada uma e total acumulado.` */
    conciliacoes.listarContasOpenFinance(req, res);
});

module.exports = router;