var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var relatorio = require("../../controllers/financeiro/relatorio_recebimentos");

/* GET Agrupamentos, situações, tipos de data e empresas liberadas */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Relatório de recebimentos: agrupamentos ("Totalizar por"; projeto e atividade só com o módulo de projetos), situações, tipos de data, empresas liberadas ao usuário e o nome do cliente em destaque (parâmetro EXIBIR_NOME_CLI_FOR). Exige 375.01.` */
    relatorio.opcoes(req, res);
});

/* GET Catálogo do filtro avançado */
router.get('/filtros', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Relatório de recebimentos: campos do filtro avançado (os da listagem de Contas a receber mais as datas de desconto, caução, cartório, perdido e protesto, conta de desconto, região, responsável e atividade) com as opções das listas e os filtros prontos. Exige 375.01.` */
    relatorio.filtros(req, res);
});

/* GET Relatório */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Relatório de recebimentos (relatório 375 do desktop): títulos a receber totalizados pelo agrupamento escolhido, sintético (uma linha por grupo) ou analítico (títulos com subtotal do grupo). Juros e multa dos títulos em aberto calculados até hoje (ou até a posição) pelas regras do tipo de recebimento, sem gravar nada. Exige 375.01; empresas liberadas e a visibilidade da listagem de Contas a receber (102.14/102.39, 141.07/154.01, 142.04).` */
        /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'sintetico (padrão) | analitico' } */
        /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'Chave de GET /relatorio_recebimentos/opcoes (padrão cliente)' } */
        /* #swagger.parameters['situacoes'] = { in: 'query', type: 'string', description: 'recebidos, pendentes, perdidos, caucao, cartorio separados por vírgula (padrão pendentes)' } */
        /* #swagger.parameters['cartorio_pendente'] = { in: 'query', type: 'string', description: 'S = em cartório só os ainda não recebidos' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['cliente'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'vencimento (padrão) | recebimento | lancamento | competencia' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date' } */
        /* #swagger.parameters['posicao'] = { in: 'query', type: 'string', format: 'date', description: 'Posição em (o &quot;Retroativo&quot; do desktop): títulos lançados até a data, com a situação daquele dia' } */
        /* #swagger.parameters['agrupamento'] = { in: 'query', type: 'string', description: 'gerados (padrão) | originadores | todos' } */
        /* #swagger.parameters['vencidos'] = { in: 'query', type: 'string', description: 'considerar | desconsiderar clientes com títulos vencidos' } */
        /* #swagger.parameters['fora_resultado'] = { in: 'query', type: 'string', description: 'S = inclui os planos financeiros fora do resultado' } */
        /* #swagger.parameters['nome'] = { in: 'query', type: 'string', description: 'R = razão social | F = nome fantasia em destaque' } */
        /* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON); 422 se inválido' } */
        /* #swagger.parameters['colunas'] = { in: 'query', type: 'string', description: 'Colunas do analítico (GET /grid_preferencia/relatorio_recebimentos)' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca no cliente, documento e nome do grupo' } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string' } */
        /* #swagger.parameters['direcao'] = { in: 'query', type: 'string', description: 'asc | desc' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500; -1 = exportação' } */
        /* #swagger.parameters['somente_total'] = { in: 'query', type: 'integer', description: '1 = só a quantidade de linhas' } */
    relatorio.listar(req, res);
});

module.exports = router;
