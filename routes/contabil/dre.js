var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var dre = require("../../controllers/contabil/dre");

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Opções do DRE contábil: empresas liberadas ao usuário, empresa e competência iniciais e os períodos. Exige 167.05 (403).` */
    dre.opcoes(req, res);
});

/* Linhas do DRE (configuração): um cadastro para todas as empresas */
router.get('/linhas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Linhas do DRE contábil em ordem, com as contas. Tipos: <code>CONTAS</code> (soma das contas da linha) e <code>SUBTOTAL</code> (soma das linhas de contas acima). <code>contas_livres</code> traz as contas analíticas de resultado que não estão em nenhuma linha. Exige 167.05 ou 167.06 (403).` */
    dre.linhas(req, res);
});

router.post('/linhas/modelo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Cria as 17 linhas do modelo pronto (ordem do art. 187 da Lei 6.404/1976), sem contas. Só com o cadastro vazio (409 se já houver linha). Registra no log de alterações. Exige 167.06 (403).` */
    dre.modelo(req, res);
});

router.put('/linhas/ordem', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Grava a ordem das linhas: <code>{ ids: [3, 1, 2] }</code> com todas as linhas, cada uma uma vez (422 se faltar ou repetir). Registra no log de alterações. Exige 167.06 (403).` */
    dre.ordenar(req, res);
});

router.post('/linhas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inclui uma linha no fim da ordem. Corpo: <b>tipo</b> (CONTAS ou SUBTOTAL), <b>nome</b> (até 120 caracteres) e <b>contas</b> (só em CONTAS; códigos reduzidos de contas de resultado, até 200; uma conta só pode estar em uma linha). 422 com a lista dos problemas. Registra no log de alterações. Exige 167.06 (403).<br><br>
        <b>Exemplo</b>: <code>{ "tipo": "CONTAS", "nome": "Despesas com vendas", "contas": [109, 176] }</code>` */
    dre.incluir(req, res);
});

router.put('/linhas/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera a linha (mesmos campos da inclusão; as contas enviadas substituem as da linha). 404 se não existir, 422 com a lista dos problemas. Registra no log de alterações. Exige 167.06 (403).` */
    dre.alterar(req, res);
});

router.delete('/linhas/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui a linha; as contas dela ficam livres. 404 se não existir. Registra no log de alterações. Exige 167.06 (403).` */
    dre.excluir(req, res);
});

router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `DRE contábil, só leitura. Para cada linha, o valor do período, o do mesmo período do ano anterior e a variação em %. Valor = créditos − débitos dos lançamentos (receita positiva, despesa negativa), sem os de apuração e encerramento. <code>fora</code> lista as contas de resultado com valor que não estão em nenhuma linha: o resultado do DRE não as inclui. Exige 167.05 (403); 422 com a lista dos problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_dre?filial=1&exercicio=2026&mes=11&periodo=acumulado</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (só as liberadas).', example: 1 } */
    /* #swagger.parameters['exercicio'] = { in: 'query', type: 'integer', description: 'Ano.', example: 2026 } */
    /* #swagger.parameters['mes'] = { in: 'query', type: 'integer', description: 'Mês (1 a 12); dispensado no período anual.', example: 11 } */
    /* #swagger.parameters['periodo'] = { in: 'query', type: 'string', description: 'mes (só o mês), acumulado (de janeiro até o mês; padrão) ou anual.', example: 'acumulado' } */
    dre.index(req, res);
});

module.exports = router;
