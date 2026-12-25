var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var lancamento_conta_corrente = require('../../controllers/financeiro/lancamento_conta_corrente');

router.get('/saldo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro'] */
	/* #swagger.security = [{ "apiKeyAuth": [], "tokenApiSax": [] }] */
	/* #swagger.description = `Saldo da conta corrente dos vendedores (créditos menos débitos), no total e por vendedor, usado no Dashboard de vendedores.<br><br>Mesmas travas do Dashboard de vendedores: 721.01 (ou 393.06) para acessar; sem 017.83, 017.13 ou 001.18 só o próprio vendedor; sem 017.83 só o departamento do usuário; só as empresas liberadas.` */
	/* #swagger.parameters['vendedor'] = { in: 'query', type: 'string', description: 'Código do vendedor ou lista separada por vírgula; -1 não traz nenhum.', example: '12,34' } */
	/* #swagger.parameters['filial'] = { in: 'query', type: 'string', description: 'Código da empresa ou lista separada por vírgula.', example: '1' } */
	/* #swagger.parameters['data_inicial'] = { in: 'query', type: 'string', format: 'date', description: 'Data do faturamento a partir de.', example: '2026-12-01' } */
	/* #swagger.parameters['data_final'] = { in: 'query', type: 'string', format: 'date', description: 'Data do faturamento até.', example: '2026-12-31' } */
	/* #swagger.responses[403] = { description: 'Sem permissão ou empresa não liberada' } */
	lancamento_conta_corrente.saldo(req, res);
});

module.exports = router;
