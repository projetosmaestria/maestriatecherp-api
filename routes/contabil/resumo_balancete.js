var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var resumo = require("../../controllers/contabil/resumo_balancete");

/* GET opções do resumo (antes de /) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, a competência inicial (a seguinte à última encerrada no ano, ou o mês atual), os modos e quantos blocos estão configurados. Exige 167.02 (403).` */
    resumo.opcoes(req, res);
});

/* Blocos do resumo (configuração) */
router.get('/blocos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Blocos do resumo do balancete em ordem, cada um com a operação no resultado (<code>+</code> soma, <code>-</code> subtrai, <code>N</code> não entra), o nome da linha de diferença mostrada depois dele (vazio = sem linha) e as contas do plano contábil (analíticas ou sintéticas). Exige 167.02 ou 167.03 (403).` */
    resumo.blocos(req, res);
});

router.put('/blocos/ordem', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Grava a ordem dos blocos: <code>{ ids: [3, 1, 2] }</code> com todos os blocos, cada um uma vez (422 se faltar ou repetir). Registra no log de alterações os blocos que mudaram de posição. Exige 167.03 (403).` */
    resumo.ordenar(req, res);
});

router.get('/blocos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Um bloco com as contas. 404 se não existir. Exige 167.02 ou 167.03 (403).` */
    resumo.bloco(req, res);
});

router.post('/blocos', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inclui um bloco no fim da ordem. Corpo: <b>nome</b> (obrigatório, até 50 caracteres, sem repetir, sem diferenciar maiúsculas), <b>operacao</b> (+, - ou N), <b>diferenca</b> (até 80 caracteres; vazio = sem linha) e <b>contas</b> (códigos reduzidos do plano contábil, até 500; repetidos são ignorados). 422 com a lista dos problemas. Registra no log de alterações. Exige 167.03 (403).<br><br>
        <b>Exemplo</b>: <code>{ "nome": "Disponível", "operacao": "+", "diferenca": "", "contas": [12, 15] }</code>` */
    resumo.incluir(req, res);
});

router.put('/blocos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera o bloco (mesmos campos da inclusão; as contas enviadas substituem as do bloco). 404 se não existir, 422 com a lista dos problemas. Registra no log de alterações. Exige 167.03 (403).` */
    resumo.alterar(req, res);
});

router.delete('/blocos/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui o bloco com as suas contas e os saldos que o SAX desktop gravou para ele (recalculados pelo desktop a cada atualização). 404 se não existir. Registra no log de alterações. Exige 167.03 (403).` */
    resumo.excluir(req, res);
});

/* GET resumo */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Resumo do balancete, só leitura (nada é gravado). Para cada bloco configurado: a linha do bloco com o total, as contas (sintética soma todas as analíticas abaixo dela no plano; o total do bloco conta cada analítica uma vez) e, se o bloco tiver, a linha de diferença com o resultado acumulado dos blocos até ele (cada bloco soma, subtrai ou não entra). Valores com o sinal pela natureza da conta (positivo do lado natural, negativo invertido). O saldo é o do fim do mês, como no balancete: saldo gravado no encerramento da última competência encerrada + lançamentos depois dele; colunas com competência não encerrada vêm com <code>provisorio: true</code>. Mensal: uma coluna por empresa e o total; anual: uma coluna por mês (até o mês atual no ano corrente) com a soma das empresas. Sem blocos, <code>sem_blocos: true</code>. Exige 167.02 (403); 422 com a lista dos problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_resumo_balancete?modo=mensal&exercicio=2026&mes=3&filiais=1,2</code>` */
    /* #swagger.parameters['modo'] = { in: 'query', type: 'string', description: 'mensal | anual.', example: 'mensal' } */
    /* #swagger.parameters['exercicio'] = { in: 'query', type: 'integer', description: 'Ano.', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', description: 'Mês da competência (1 a 12; só no mensal).', example: 3 } */
    /* #swagger.parameters['filiais'] = { in: 'query', type: 'string', description: 'Empresas separadas por vírgula (todas as liberadas se vazio).', example: '1,2' } */
    resumo.index(req, res);
});

module.exports = router;
