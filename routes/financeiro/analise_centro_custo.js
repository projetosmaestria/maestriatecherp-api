var express = require('express');
var router = express.Router();
var verificarjwt = require("../../middlewares/verificarjwt");
var analise = require("../../controllers/financeiro/analise_centro_custo");

/* GET Naturezas liberadas, agrupamentos, tipos de data, situações e empresas */
router.get('/opcoes', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Análise por centro de custo: naturezas que o usuário pode ver (recebimentos com 375.01, pagamentos com 386.01), agrupamentos (projeto só com o módulo de projetos), tipos de data, situações, empresas liberadas, período padrão (mês atual) e limites.` */
    analise.opcoes(req, res);
});

/* GET Análise */
router.get('/', verificarjwt, (req, res) => {
        /* #swagger.tags = ['Financeiro'] */
        /* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
        /* #swagger.description = `Análise por centro de custo (desktop TFrm_RelAnaliseFinanceira): recebimentos e pagamentos do período com o resultado (recebimentos − pagamentos, previsto pelo valor e realizado pelo valor pago), por centro de custo, plano financeiro, projeto ou sem agrupamento. O título com rateio entra dividido pelas linhas do rateio; os filtros de plano, centro de custo e projeto valem para cada parte. Recebimentos exigem 375.01 e pagamentos 386.01, com a visibilidade das listagens; só títulos não agrupados em outro. Somente leitura.` */
        /* #swagger.parameters['tipo'] = { in: 'query', type: 'string', description: 'analitico (padrão: as partes dos títulos com subtotal por grupo) | sintetico (uma linha por grupo)' } */
        /* #swagger.parameters['agrupar'] = { in: 'query', type: 'string', description: 'centro_custo (padrão) | plano_financeiro | projeto | nenhum' } */
        /* #swagger.parameters['naturezas'] = { in: 'query', type: 'string', description: 'recebimentos, pagamentos separados por vírgula (padrão: as liberadas)' } */
        /* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'todas (padrão) | baixados | pendentes' } */
        /* #swagger.parameters['tipo_data'] = { in: 'query', type: 'string', description: 'lancamento (padrão) | vencimento | pagamento | competencia' } */
        /* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', required: true } */
        /* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', required: true, description: 'Até 5 anos depois da inicial' } */
        /* #swagger.parameters['filial'] = { in: 'query', type: 'integer', description: 'Sem filial: as empresas liberadas' } */
        /* #swagger.parameters['planos'] = { in: 'query', type: 'string', description: 'Códigos de plano financeiro separados por vírgula (até 200)' } */
        /* #swagger.parameters['centros'] = { in: 'query', type: 'string', description: 'Códigos de centro de custo separados por vírgula (até 200)' } */
        /* #swagger.parameters['projetos'] = { in: 'query', type: 'string', description: 'Códigos de projeto separados por vírgula (até 200; só com o módulo de projetos)' } */
        /* #swagger.parameters['nome'] = { in: 'query', type: 'string', description: 'R = razão social | F = nome fantasia do cliente/fornecedor' } */
        /* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Busca no cliente/fornecedor, documento, código e nome do grupo' } */
        /* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'Dentro do grupo: vencimento (padrão) | data_lancamento | data_pagamento | documento | pessoa_nome | valor | valor_pago' } */
        /* #swagger.parameters['direcao'] = { in: 'query', type: 'string', description: 'asc | desc' } */
        /* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
        /* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500; -1 = exportação' } */
    analise.listar(req, res);
});

module.exports = router;
