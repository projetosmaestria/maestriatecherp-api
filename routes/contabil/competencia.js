var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var competencia = require("../../controllers/contabil/competencia");

/* GET competências contábeis */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Lista as competências contábeis (principal.contabil_competencia) das empresas liberadas ao usuário, com a empresa e a situação (A aberta, E encerrada).<br><br>
        <b>Exemplo</b>: <code>GET /competencia?texto=2026&situacao=A</code>` */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Mês/ano (03/2026), ano (2026), mês (3 ou mar) ou parte do nome da empresa.', example: '2026' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (0 = competências sem empresa).', example: 1 } */
    /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'A = abertas; E = encerradas.', example: 'A' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /competencia/filtros.' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas escolhidas na grid (catálogo de GET /grid_preferencia/competencias_contabeis).' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', description: '1 = devolve só o total (contagem do filtro avançado).' } */
    competencia.index(req, res);
});

/* GET catálogo do filtro avançado (antes de /:id) */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Campos, operadores, opções das listas e filtros prontos do filtro avançado da listagem de competências.` */
    competencia.filtros(req, res);
});

/* GET empresas liberadas (antes de /:id) */
router.get('/empresas', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário (Colaboradores > Liberação de filial), para o filtro e o cadastro de competências.` */
    competencia.empresas(req, res);
});

/* GET competência */
router.get('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Competência com o movimento do período (<code>movimento</code>: lotes, lançamentos, lotes de encerramento e saldos). 404 se não existe ou a empresa não é liberada ao usuário.` */
    competencia.read(req, res);
});

/* POST competência */
router.post('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Inclui a competência (corpo: <code>{ filial, exercicio, mes }</code>). Exige 163.01 (403); 422 com os problemas (empresa, mês, ano com 4 dígitos, competência repetida).` */
    competencia.create(req, res);
});

/* GET prévia do encerramento */
router.get('/:id/encerramento', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Prévia do encerramento da competência (mensal ou anual, pela estrutura contábil da empresa), sem gravar: meses, contas de resultado a zerar com débitos, créditos e saldo, resultado (lucro ou prejuízo), contas usadas, <code>problemas</code> que impedem o encerramento, <code>avisos</code> e a <code>conferencia</code> a devolver em <code>POST /competencia/:id/encerrar</code>. Exige 176.01 (403); 409 se já está encerrada ou se há período posterior encerrado.` */
    competencia.previaEncerramento(req, res);
});

/* POST encerramento */
router.post('/:id/encerrar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Encerra a competência (ou o ano, no encerramento anual), tudo numa transação: zera as contas de resultado num lote de encerramento, leva o resultado para a conta de lucro ou prejuízo, grava os saldos do período, encerra lotes, lançamentos e competências e abre a seguinte. Corpo: <code>{ conferencia }</code> da prévia. Exige 176.01 (403); 409 se algo mudou depois da prévia; 422 com <code>erros</code> (ordem dos meses, contas do encerramento, lançamento sem conta ou em conta sintética).` */
    competencia.encerrar(req, res);
});

/* POST estorno do encerramento */
router.post('/:id/estornar', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Estorna o encerramento da competência, como o desktop: exclui os lotes de encerramento do período e os lançamentos deles, reabre lançamentos, lotes, saldos e a competência, tudo numa transação. Começa pela última encerrada da empresa (409 se houver posterior) e, no encerramento anual, reabre todos os meses do ano encerrados juntos (<code>meses</code>). Exige 176.01 (403); 422 se a competência não está encerrada.` */
    competencia.estornar(req, res);
});

/* PUT competência */
router.put('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Altera empresa, mês e ano da competência. Exige 163.01 (403); 409 se estiver encerrada ou tiver movimento (lotes ou saldos) e o período mudar; 422 com os problemas.` */
    competencia.update(req, res);
});

/* DELETE competência(s) */
router.delete('/:id', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Exclui uma ou várias competências (códigos separados por vírgula), tudo ou nada: 409 com as encerradas ou com movimento (lotes contábeis ou saldos). Exige 163.01.<br><br>
        <b>Exemplo</b>: <code>DELETE /competencia/3,4</code>` */
    competencia.delete(req, res);
});

module.exports = router;
