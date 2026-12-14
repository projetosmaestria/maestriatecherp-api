var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var diario = require("../../controllers/contabil/diario");

/* GET relatório diário: uma página dos lançamentos com os totais */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Relatório diário (livro diário): os lançamentos do período em ordem de empresa, data do lançamento, lote e lançamento, cada um com a conta a débito, a conta a crédito (código contábil e nome), o histórico, o documento e o valor, uma página por vez. Devolve também os totais dos filtros: quantidade de lançamentos, soma dos valores e quantos são de competências ainda não encerradas (o livro é provisório). Período pela competência do lote, pelas datas de lançamento ou pelos dois. Permissão 165.01; 422 com a lista dos problemas dos filtros.<br><br>
        <b>Exemplo</b>: <code>GET /contabil_diario?filial=1&competencia=2026-03&limit=50&offset=0</code>` */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Empresa (vazio = todas as liberadas; obrigatória com o parâmetro &quot;Exigir a empresa nos cadastros&quot;).', example: 1 } */
    /* #swagger.parameters['competencia'] = { in: 'query', type: 'string', description: 'Competência do lote (AAAA-MM ou MM/AAAA).', example: '2026-03' } */
    /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', description: 'Data do lançamento a partir de (AAAA-MM-DD).' } */
    /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', description: 'Data do lançamento até (AAAA-MM-DD).' } */
    /* #swagger.parameters['conta'] = { in: 'query', type: 'integer', description: 'Só os lançamentos com esta conta (código reduzido) a débito ou a crédito.' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca: histórico, documento, código ou nome da conta, número do lote ou do lançamento, valor (1.234,56), data (dd/mm/aaaa) ou competência (mm/aaaa).' } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Lançamentos por página (até 500; padrão 50).', example: 50 } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos lançamentos pular.', example: 0 } */
    diario.index(req, res);
});

/* GET opções da tela */
router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `Empresas liberadas ao usuário, a empresa inicial (com "Exigir a empresa nos cadastros", a do login), a competência inicial (a primeira aberta do ano, ou o mês atual) e a data de hoje, para o relatório diário.` */
    diario.opcoes(req, res);
});

/* GET todos os lançamentos (exportação) */
router.get('/completo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Contábil'] */
    /* #swagger.description = `O diário inteiro com os filtros da tela, para a exportação: os totais, a razão social e o CNPJ de cada empresa (cabeçalho do livro) e todos os lançamentos, na ordem do livro. Até 100.000 lançamentos (ou o limite pedido); acima disso, 422.` */
    /* #swagger.parameters['limite'] = { in: 'query', type: 'integer', description: 'Máximo de lançamentos (até 100.000).' } */
    diario.completo(req, res);
});

module.exports = router;
