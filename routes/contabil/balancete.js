var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var balancete = require("../../controllers/contabil/balancete");

/* GET opções do balancete (antes de /) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, a empresa e a competência iniciais (a seguinte à última encerrada no ano, ou o mês atual) e as listas dos filtros (modos, níveis e tipos de conta). Exige 167.01 (403).` */
    balancete.opcoes(req, res);
});

/* GET balancete */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Balancete de uma empresa, só leitura (nada é gravado). Mensal: cada conta do plano marcada para o balancete com saldo anterior (saldo gravado no encerramento da última competência encerrada antes do período + lançamentos depois dela; contas de resultado partem do zero, a não ser com <code>resultado=S</code>), débitos e créditos da competência (todos os lotes) e saldo atual, com D/C. Anual: o saldo de cada conta no fim de cada mês do exercício (até o mês atual no ano corrente) e o total (saldo do último mês). Sintéticas somam as analíticas abaixo delas. Devolve o cabeçalho (empresa, situação da competência, de onde vem o saldo anterior, meses), as contas (<code>data</code>) e os totais (débitos, créditos, diferença e o movimento em contas fora do balancete). Exige 167.01 (403); 422 com a lista dos problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_balancete?filial=1&modo=mensal&exercicio=2026&mes=3&nivel=analitico&tipo_conta=todas</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (obrigatória, liberada ao usuário).', example: 1 } */
    /* #swagger.parameters['modo'] = { in: 'query', type: 'string', description: 'mensal | anual.', example: 'mensal' } */
    /* #swagger.parameters['exercicio'] = { in: 'query', type: 'integer', description: 'Ano.', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', description: 'Mês da competência (1 a 12; só no mensal).', example: 3 } */
    /* #swagger.parameters['nivel'] = { in: 'query', type: 'string', description: 'analitico (todas as contas) | sintetico (só as sintéticas).', example: 'analitico' } */
    /* #swagger.parameters['tipo_conta'] = { in: 'query', type: 'string', description: 'todas | A (ativo) | P (passivo) | L (patrimônio líquido) | patrimoniais (A, P e L) | R (resultado) | C (compensação).', example: 'todas' } */
    /* #swagger.parameters['zeradas'] = { in: 'query', type: 'string', description: 'S = inclui as contas sem saldo e sem movimento.', example: 'N' } */
    /* #swagger.parameters['resultado'] = { in: 'query', type: 'string', description: 'S = as contas de resultado levam o saldo anterior (o &quot;Ignorar lançamentos da apuração&quot; do desktop); N = partem do zero.', example: 'N' } */
    balancete.index(req, res);
});

module.exports = router;
