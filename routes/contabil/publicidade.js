var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var publicidade = require("../../controllers/contabil/publicidade");

/* GET opções (antes de /) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Opções do planejamento e realização em publicidade: empresas liberadas, a empresa inicial (a primeira com contas marcadas), o exercício e a competência iniciais (a última encerrada no ano, ou o mês atual) e as opções de contas. Exige 169.02 (403).` */
    publicidade.opcoes(req, res);
});

/* GET contas da empresa */
router.get('/contas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Contas de resultado do plano contábil (ativas, ou inativas já marcadas) separadas em <code>receitas</code> (natureza crédito) e <code>despesas</code> (natureza débito), com <code>marcada</code> e <code>recuperacao</code> da empresa. 422 sem empresa ou com empresa não liberada. Exige 169.02 (403).<br><br>
        <b>Exemplo</b>: <code>GET /contabil_publicidade/contas?filial=1</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.', example: 1 } */
    publicidade.contas(req, res);
});

/* PUT contas da empresa */
router.put('/contas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Grava as contas do relatório da empresa numa transação (substitui as anteriores) e registra a alteração no log. <code>recuperacao</code>: receitas que entram como recuperação de despesa (precisam estar em <code>receitas</code>). 422 com a lista dos problemas (conta que não existe, que não é de resultado ou de outra natureza). Exige 169.01 (403).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, receitas: [9062, 9064], despesas: [9066, 9067], recuperacao: [9064] } } */
    publicidade.gravarContas(req, res);
});

/* PUT saldo acumulado anterior */
router.put('/saldo_anterior', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Grava o saldo acumulado anterior do exercício na competência 12 do ano anterior (como o desktop) e registra a alteração no log. 422 se a competência não está cadastrada ou o valor é inválido. Exige 169.01 (403).` */
    /* #swagger.parameters['body'] = { in: 'body', schema: { filial: 1, exercicio: 2026, valor: 18500 } } */
    publicidade.gravarSaldoAnterior(req, res);
});

/* GET relatório */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Planejamento e realização em publicidade, só leitura: realizado de janeiro até a competência <code>ate</code> das contas marcadas para a empresa, mês a mês e no total, em <code>data</code> (bloco R = receitas; D = despesas, com as receitas marcadas como recuperação de despesa). Valores pela natureza da conta, calculados dos lançamentos sem apuração e encerramento; sintéticas somam as analíticas. <code>totais.meses</code> com receitas, recuperações, despesas, saldo do mês (receitas + recuperações − despesas, cada analítica uma vez) e acumulado a partir de <code>saldo_anterior</code>; <code>meses[].provisorio</code> quando a competência não está encerrada. Sem contas marcadas: <code>configurado: false</code>. Exige 169.02 (403); 422 com a lista dos problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_publicidade?filial=1&exercicio=2026&ate=10</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.', example: 1 } */
    /* #swagger.parameters['exercicio'] = { in: 'query', type: 'integer', description: 'Ano.', example: 2026 } */
    /* #swagger.parameters['ate'] = { in: 'query', type: 'integer', description: 'Até a competência (mês de 1 a 12).', example: 10 } */
    /* #swagger.parameters['contas'] = { in: 'query', type: 'string', description: 'todas | totalizadoras (sintéticas) | operacionais (analíticas).', example: 'todas' } */
    /* #swagger.parameters['zeradas'] = { in: 'query', type: 'string', description: 'S mostra as contas sem movimento no período.', example: 'N' } */
    publicidade.index(req, res);
});

module.exports = router;
