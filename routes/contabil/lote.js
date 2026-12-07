var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var lote = require("../../controllers/contabil/lote");

/* GET lotes de lançamentos contábeis */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lista os lotes de lançamentos contábeis (principal.contabil_lote) das empresas liberadas ao usuário, com a competência, a origem (M manual, P pagar, R receber, I arquivo retorno), a situação e o total (soma dos lançamentos).<br><br>
        <b>Exemplo</b>: <code>GET /contabil_lote?texto=03/2026&origem=M</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Número do lote ou do título, data (dd/mm/aaaa), competência (mm/aaaa) ou parte do histórico, do complemento ou do documento.', example: '03/2026' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa.', example: 1 } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A = abertos; E = encerrados.', example: 'A' } */
    /* #swagger.parameters['origem'] = { in: 'query', type: 'string', description: 'M = manual; P = pagar; R = receber; I = arquivo retorno da imobiliária.', example: 'M' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Data do lançamento a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data do lançamento até (AAAA-MM-DD).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /contabil_lote/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/lotes_contabeis).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total (contagem do filtro avançado).' } */
    lote.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado da listagem de lotes contábeis.` */
    lote.filtros(req, res);
});

/* GET opções da tela (antes de /:id) */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, o parâmetro <code>exigir_empresa</code> e a empresa do lote novo (<code>filial_inicial</code>: a do login com o parâmetro em S, senão a única liberada).` */
    lote.opcoes(req, res);
});

/* GET competências da empresa (antes de /:id) */
router.get('/competencias', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Competências da empresa (<code>filial</code>, liberada ao usuário) para o cadastro do lote, das mais recentes às mais antigas, e a sugerida para o lote novo (<code>sugerida</code>: a primeira aberta depois da última encerrada, como o desktop).` */
    lote.competencias(req, res);
});

/* GET relatório de conferência (antes de /:id) */
router.get('/conferencia', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lotes com todos os lançamentos para o relatório de conferência: os de <code>ids</code> (separados por vírgula) ou os dos filtros da listagem. Até 200 lotes por vez (422 acima disso).` */
    lote.conferencia(req, res);
});

/* GET resumo (prévia da listagem) */
router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `O lote com os primeiros 20 lançamentos, para a prévia da listagem. 404 se não existe ou a empresa não é liberada ao usuário.` */
    lote.resumo(req, res);
});

/* GET lote */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lote com os lançamentos (contas, valor, histórico padrão, complemento e, nos lotes da integração, o título, a baixa e o documento). 404 se não existe ou a empresa não é liberada ao usuário.` */
    lote.read(req, res);
});

/* POST lote */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inclui o lote manual. Corpo: <code>{ filial, competencia (código), data_lancamento, historico, total_conferencia?, lancamentos: [{ conta_debito, conta_credito, valor, historico_codigo?, complemento? }] }</code>. Exige 164.02 (403); 422 com os problemas (empresa, competência aberta, contas do plano financeiro não totalizadoras e diferentes, valor maior que zero, total de conferência).` */
    lote.create(req, res);
});

/* POST recálculo */
router.post('/:id/recalcular', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Recalcula os lançamentos do lote gerado pela integração a partir dos títulos e das baixas, como o desktop (Recalcular lote), numa transação. Exige 164.06 (403); 409 com o lote ou a competência encerrados; 422 para lote manual. Com <code>?simular=1</code> só devolve os lançamentos calculados, sem gravar.` */
    lote.recalcular(req, res);
});

/* PUT lote */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera o lote (mesmo corpo do POST; os lançamentos que já existiam vêm com o <code>id</code> e mantêm título, baixa, tipo e documento da integração). Exige 164.03 e, nos lotes da integração, também 164.06 (403); 409 com o lote ou a competência encerrados; 422 com os problemas.` */
    lote.update(req, res);
});

/* DELETE lote(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui um ou vários lotes (números separados por vírgula) com os lançamentos e as baixas parciais, tudo ou nada: 409 com os encerrados ou de competência encerrada. Exige 164.04.<br><br>
        <b>Exemplo</b>: <code>DELETE /contabil_lote/3,4</code>` */
    lote.delete(req, res);
});

module.exports = router;
