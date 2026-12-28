var express = require('express');
var verificarjwt = require('../../middlewares/verificarjwt');
var c = require('../../controllers/crm/painel');

/*
 * CRM > Painel do CRM (tela inicial do módulo CRM): indicadores de leads, oportunidades, minhas tarefas e evolução
 * mensal. Cada bloco segue a permissão da tela de origem (191.01 leads, 190.01 oportunidades), conferida no controller;
 * bloco sem permissão volta com bloqueado e a mensagem do caminho (o endpoint não responde 403).
 */
var router = express.Router();

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.description = 'Painel do CRM (tela inicial do módulo): leads (novos e variação sobre o período anterior, taxa de conversão, abertos, vencidos, quentes, sem vendedor, retornos de hoje e atrasados, por mídia e por fase), oportunidades (abertas e valor, atrasadas, novas, encerradas por status, por fase, por colaborador, por probabilidade e as próximas previsões de término), as tarefas abertas do CRM do usuário e a evolução dos últimos 6 meses. Cada bloco segue a permissão e a visibilidade da tela de origem (191.01, 191.11 e 191.12 nos leads; 190.01 nas oportunidades; empresa da estratégia nos dois); sem a permissão o bloco volta <code>{ bloqueado: true, mensagem }</code>.'
	   #swagger.parameters['periodo'] = { in: 'query', description: 'Dias do período: 7, 30 (padrão), 90, 180 ou 365.', type: 'integer' }
	   #swagger.parameters['estrategia'] = { in: 'query', description: 'Código da estratégia (só as de empresas liberadas ao usuário).', type: 'integer' }
	   #swagger.parameters['pessoa'] = { in: 'query', description: '<code>eu</code>: só os leads e as oportunidades do próprio usuário.', type: 'string' } */
	c.painel(req, res);
});

module.exports = router;
