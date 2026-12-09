var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var movimento = require("../../controllers/imobiliaria/movimento_aluguel");

/* GET Movimento de aluguel por período (Imobiliária > Relatórios gerenciais > Movimento de aluguel por período) */
router.get('/', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Movimento das ordens de faturamento de aluguel com o vencimento inicial no período, das empresas liberadas ao usuário: uma linha por ordem × locação × imóvel × proprietário, com bruto, desconto, locação (parcela), I.R., outros e taxa de administração. Devolve <code>total</code> e <code>totais</code>. Período obrigatório (422 sem ele). Exige a permissão 457.01.<br><br>
        <b>Exemplo</b>: <code>GET /movimento_aluguel?data_inicio=2025-01-01&data_fim=2025-01-31&filial=1</code>` */
    /* #swagger.parameters['data_inicio'] = { in: 'query', type: 'string', required: true, example: '2025-01-01' } */
    /* #swagger.parameters['data_fim'] = { in: 'query', type: 'string', required: true, example: '2025-01-31' } */
    /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['proprietario'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['locatario'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['imovel'] = { in: 'query', type: 'integer' } */
    /* #swagger.parameters['servico'] = { in: 'query', type: 'integer', description: 'Só os lançamentos deste serviço (linhas e valores).' } */
    /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Descrição da ordem, locatário, proprietário, imóvel, número da ordem ou da locação.' } */
    /* #swagger.parameters['ids'] = { in: 'query', type: 'string', description: 'Linhas selecionadas (ordem-locação-imóvel-proprietário, separadas por vírgula).' } */
    /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON), com os campos de GET /movimento_aluguel/filtros.' } */
    /* #swagger.parameters['somente_total'] = { in: 'query', type: 'string', example: '1' } */
    /* #swagger.parameters['colunas'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['ordem'] = { in: 'query', type: 'string' } */
    /* #swagger.parameters['offset'] = { in: 'query', type: 'integer', example: 0 } */
    /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', example: 100 } */
    movimento.index(req, res);
});

/* Rotas fixas antes de /:id */
router.get('/filtros', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Campos, operadores e filtros prontos do filtro avançado do Movimento de aluguel por período. Exige 457.01.` */
    movimento.filtros(req, res);
});

router.get('/opcoes', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Empresas liberadas e o período inicial (o mês atual). Exige 457.01.` */
    movimento.opcoes(req, res);
});

router.get('/relatorio', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `As linhas da listagem (mesmos filtros) na ordem do relatório do desktop, cada uma com os lançamentos (sem a taxa; só o serviço do filtro) e os documentos dos títulos gerados. Exige 457.01.` */
    movimento.relatorio(req, res);
});

router.get('/planilha_anual', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `Planilha anual do desktop: uma linha por empresa × proprietário × locação × imóvel, com os 12 meses (pelo vencimento final da ordem) de aluguel, desconto, outros e líquido. Período dentro de um ano (422 se não). Exige 457.01.` */
    movimento.planilhaAnual(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
    /* #swagger.tags = ['Imobiliária'] */
    /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
    /* #swagger.description = `A linha (chave ordem-locação-imóvel-proprietário) com os lançamentos da ordem, inclusive a taxa, e os títulos a receber gerados, sem repetir o título. Ordem de empresa não liberada: 404. Exige 457.01.` */
    movimento.resumo(req, res);
});

module.exports = router;
