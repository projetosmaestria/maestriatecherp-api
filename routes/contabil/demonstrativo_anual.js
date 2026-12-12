var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var demonstrativo = require("../../controllers/contabil/demonstrativo_anual");

/* GET opções do demonstrativo (antes de /) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, a empresa inicial, o ano atual, o "até o mês" inicial (o último mês encerrado no ano; sem nenhum, o mês atual) e quantas linhas estão configuradas. Exige 169.02 (403).` */
    demonstrativo.opcoes(req, res);
});

router.get('/mes_padrao', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `"Até o mês" padrão da empresa no ano: o último mês encerrado; sem nenhum, o mês atual no ano corrente e dezembro nos anos passados. 422 sem empresa e ano ou com empresa não liberada. Exige 169.02 (403).` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.', example: 1 } */
    /* #swagger.parameters['exercicio'] = { in: 'query', type: 'integer', description: 'Ano.', example: 2026 } */
    demonstrativo.mesPadrao(req, res);
});

/* Linhas do demonstrativo (configuração) */
router.get('/linhas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Linhas do demonstrativo anual em ordem. Tipos: <code>C</code> contas (uma ou várias contas do plano contábil somadas), <code>L</code> líquido (soma das <code>qtde_linhas</code> linhas de contas logo acima), <code>S</code> subtotal (acumulado das linhas de contas acima) e <code>I</code> informativa (contas mostradas depois do total, fora dele). Exige 169.02 ou 169.03 (403).` */
    demonstrativo.linhas(req, res);
});

router.put('/linhas/ordem', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Grava a ordem das linhas: <code>{ ids: [3, 1, 2] }</code> com todas as linhas, cada uma uma vez (422 se faltar ou repetir). Registra no log de alterações as linhas que mudaram de posição. Exige 169.03 (403).` */
    demonstrativo.ordenar(req, res);
});

router.get('/linhas/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Uma linha com as contas. 404 se não existir. Exige 169.02 ou 169.03 (403).` */
    demonstrativo.linha(req, res);
});

router.post('/linhas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inclui uma linha no fim da ordem. Corpo: <b>tipo</b> (C, L, S ou I), <b>nome</b> (até 80 caracteres; obrigatório no líquido e no subtotal; nas linhas de contas, vazio = nome da primeira conta), <b>qtde_linhas</b> (só no líquido: 1 a 20 linhas de contas acima, padrão 2) e <b>contas</b> (só em C e I: códigos reduzidos do plano contábil, até 200; uma conta só pode estar em uma linha). 422 com a lista dos problemas. Registra no log de alterações. Exige 169.03 (403).<br><br>
        <b>Exemplo</b>: <code>{ "tipo": "C", "nome": "Outras despesas", "contas": [109, 176] }</code>` */
    demonstrativo.incluir(req, res);
});

router.put('/linhas/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera a linha (mesmos campos da inclusão; as contas enviadas substituem as da linha). 404 se não existir, 422 com a lista dos problemas. Registra no log de alterações. Exige 169.03 (403).` */
    demonstrativo.alterar(req, res);
});

router.delete('/linhas/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui a linha e as suas contas. 404 se não existir. Registra no log de alterações. Exige 169.03 (403).` */
    demonstrativo.excluir(req, res);
});

/* GET demonstrativo */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Demonstrativo anual, só leitura (nada é gravado). Para cada linha configurada, o valor de janeiro até o mês escolhido (meses seguintes vêm <code>null</code>), o total e o % sobre o total geral. Valor do mês = movimento das contas na competência (débitos − créditos: despesa positiva, crédito negativo), todos os lotes menos os de apuração e encerramento; conta sintética soma as analíticas abaixo dela e cada analítica entra só na linha da conta configurada mais próxima dela. Líquido e subtotal pela configuração; informativas depois do total, fora dele. Meses com competência não encerrada vêm com <code>provisorio: true</code>. <code>contas_fora</code> lista as contas de resultado com movimento no ano que não estão em nenhuma linha. Sem linhas, <code>sem_linhas: true</code>. Exige 169.02 (403); 422 com a lista dos problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_demonstrativo_anual?filial=1&exercicio=2026&mes=11</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas).', example: 1 } */
    /* #swagger.parameters['exercicio'] = { in: 'query', type: 'integer', description: 'Ano.', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', description: 'Até o mês (1 a 12; padrão: o último encerrado no ano).', example: 11 } */
    /* #swagger.parameters['zeradas'] = { in: 'query', type: 'string', description: 'S mostra as linhas de contas zeradas no período.', example: 'N' } */
    demonstrativo.index(req, res);
});

module.exports = router;
