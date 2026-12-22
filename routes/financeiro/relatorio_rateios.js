var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var relatorio = require("../../controllers/financeiro/relatorio_rateios");

/* GET Agrupamentos, naturezas liberadas, tipos de data, situações e empresas liberadas */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Relatório de rateios: agrupamentos (projeto e atividade só com o módulo de projetos), naturezas liberadas (recebimentos com a 102.33, pagamentos com a 115.21), tipos de data, situações, títulos agrupados, empresas liberadas ao usuário e o período padrão. Exige 102.33 ou 115.21.` */
    relatorio.opcoes(req, res);
});

/* GET Catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Relatório de rateios: campos do filtro avançado (título, cliente e fornecedor, linha do rateio, valores e datas) com as opções das listas e os filtros prontos. Exige 102.33 ou 115.21.` */
    relatorio.filtros(req, res);
});

/* GET Relatório */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Relatório de rateios: linhas do rateio dos títulos a receber e a pagar, com o valor e o percentual gravados, analítico (uma linha por linha do rateio, com o subtotal do grupo) ou sintético (uma linha por grupo). Recebimentos e pagamentos são totalizados separados. O campo diferente marca o título em que a soma do rateio não fecha com o valor. Exige 102.33 (mostra os recebimentos) ou 115.21 (mostra os pagamentos); valem as empresas liberadas e a visibilidade das listagens de Recebimentos e de Pagamentos.` */
        /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'analitico (padrão) | sintetico' } */
        /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'nenhum (padrão) | plano_financeiro | centro_custo | projeto | atividade | pessoa | empresa' } */
        /* #swagger.parameters['naturezas'] = { in: 'query', type: 'string', description: 'recebimentos, pagamentos separados por vírgula (padrão: as liberadas)' } */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'todas (padrão) | abertos | baixados' } */
        /* #swagger.parameters['titulos'] = { in: 'query', type: 'string', description: 'gerados (padrão: sem os agrupados em outro título) | originais (só os agrupados em outro) | todos' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'integer', description: 'Sozinho, deixa só os recebimentos do cliente' } */
        /* #swagger.parameters['fornecedor'] = { in: 'query', type: 'integer', description: 'Sozinho, deixa só os pagamentos ao fornecedor' } */
        /* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'lancamento (padrão) | vencimento | pagamento' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['nome'] = { in: 'query', type: 'string', description: 'R = razão social | F = nome fantasia em destaque' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON); 422 se inválido' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas do analítico (GET /grid_preferencia/relatorio_rateios)' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca no cliente/fornecedor, documento, plano, centro de custo e projeto' } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['direcao'] = { in: 'query', type: 'string', description: 'asc | desc' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500; -1 = exportação' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a quantidade de linhas' } */
    relatorio.listar(req, res);
});

module.exports = router;
