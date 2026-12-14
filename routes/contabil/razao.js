var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var razao = require("../../controllers/contabil/razao");

/* GET relatório razão: resumo por conta */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Relatório razão: uma linha por empresa e conta com lançamentos no período, com saldo anterior (saldo da última competência encerrada da empresa antes do período mais os lançamentos depois dela; conta de resultado parte do zero), débitos, créditos, saldo final (valor e D/C) e quantidade de lançamentos. Período pela competência do lote, pelas datas de lançamento ou pelos dois. Permissão 166.01; 422 com a lista dos problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_razao?filial=1&competencia=2026-03&ordem=contabil</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (vazio = todas as liberadas; obrigatória com o parâmetro &quot;Exigir a empresa nos cadastros&quot;).', example: 1 } */
    /* #swagger.parameters['competencia'] = { in: 'query', type: 'string', description: 'Competência do lote (AAAA-MM ou MM/AAAA).', example: '2026-03' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Data do lançamento a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data do lançamento até (AAAA-MM-DD).' } */
    /* #swagger.parameters['conta'] = { in: 'query', type: 'integer', description: 'Só esta conta (código reduzido).' } */
    /* #swagger.parameters['contrapartidas'] = { in: 'query', type: 'string', description: 'S = com a conta, inclui as contas de contrapartida (cada uma com todo o seu movimento no período).' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'contabil (código contábil), reduzido ou nome.', example: 'contabil' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca nas contas: código reduzido, parte do código contábil ou do nome.' } */
    razao.index(req, res);
});

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, a empresa inicial (com "Exigir a empresa nos cadastros", a do login), a competência inicial (a seguinte à última encerrada no ano, ou o mês atual) e as ordens do relatório razão.` */
    razao.opcoes(req, res);
});

/* GET todas as contas com os lançamentos (exportação) */
router.get('/completo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `O razão inteiro com os filtros da tela: o resumo de cada conta e os lançamentos (data, lote, contrapartida, histórico, débito, crédito e saldo depois de cada um). Até 100.000 lançamentos (ou o limite pedido); acima disso, 422.` */
    /* #swagger.parameters['limite'] = { in: 'query', type: 'integer', description: 'Máximo de lançamentos (até 100.000).' } */
    razao.completo(req, res);
});

/* GET razão de uma conta */
router.get('/conta/:conta', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `O razão de uma conta numa empresa no período (mesmos filtros do resumo): saldo anterior, cada lançamento com a contrapartida, o histórico e o saldo, e os totais. 404 se a conta não tiver lançamentos no período ou a empresa não for liberada; 422 acima de 20.000 lançamentos.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_razao/conta/152?filial_conta=1&competencia=2026-03</code>` */
    /* #swagger.parameters['filial_conta'] = { in: 'query', type: 'integer', description: 'Empresa da linha do resumo.', example: 1 } */
    razao.conta(req, res);
});

module.exports = router;
