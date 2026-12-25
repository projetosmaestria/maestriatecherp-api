const express = require('express');
const router = express.Router();
const verificarjwt = require('../../middlewares/verificarjwt');
const fechamento = require('../../controllers/contabil/fechamento_fiscal');

/* Contábil e Escrita > SPED e arquivos > Conferência do mês: fechamento e reabertura do mês fiscal. */

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Contábil - Fechamento do mês fiscal']
	   #swagger.description = 'Situação do mês fiscal de uma empresa liberada ao usuário: { data: { filial, mes, fechado, terminado, usuario, data, transmitidos (SPEDs do mês já transmitidos), eventos: [{ tipo: FECHAMENTO ou REABERTURA, data, usuario, motivo, pendencias, documentos, transmitidos }] } }. Exige 1074.01 (403). 404 para empresa não liberada; 422 sem a empresa ou com o mês inválido ou futuro.'
	   #swagger.parameters['filial'] = { in: 'query', required: true, type: 'integer', description: 'Código da empresa' }
	   #swagger.parameters['mes'] = { in: 'query', required: true, type: 'string', description: 'Mês (AAAA-MM)' } */
	fechamento.index(req, res);
});

router.get('/alteracoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Contábil - Fechamento do mês fiscal']
	   #swagger.description = 'Notas e CT-e que mudaram depois que o mês foi fechado (o SAX desktop não conhece a trava): { fechado, total, data: [{ tipo: MUDOU, ENTROU ou SAIU, origem: NOTA ou CTE, documento, numero, serie, data, total, mudancas: [texto] }] }, até 200. Mês aberto volta vazio. Exige 1074.01 (403).'
	   #swagger.parameters['filial'] = { in: 'query', required: true, type: 'integer', description: 'Código da empresa' }
	   #swagger.parameters['mes'] = { in: 'query', required: true, type: 'string', description: 'Mês (AAAA-MM)' } */
	fechamento.alteracoes(req, res);
});

router.post('/fechar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Contábil - Fechamento do mês fiscal']
	   #swagger.description = 'Fecha o mês fiscal da empresa. Confere o mês inteiro antes (os blocos de GET /contabil_conferencia_mes). Com o mês fechado, espelho fiscal, CIAP, apurações, ajustes e geração dos SPEDs respondem 409. Exige 1074.02 (403). 422 com pendencias quando há item grave (tipo grave), item que o usuário não pode conferir (sem_permissao) ou mês que ainda não terminou. 409 com pendencias e tipo confirmar quando há avisos: envie de novo com a assinatura de cada um em confirmadas. 409 também se já estiver fechado.'
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { filial: 1, mes: '2026-11', confirmadas: ['numeracao:2'] } } */
	fechamento.fechar(req, res);
});

router.post('/reabrir', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Contábil - Fechamento do mês fiscal']
	   #swagger.description = 'Reabre o mês fiscal, com o motivo (5 a 500 caracteres), e avisa no sino quem fechou. A resposta traz em transmitidos os SPEDs do mês já entregues, que precisam ser retificados se algo mudar. Exige 1074.03 (403). 409 se o mês não estiver fechado; 422 sem o motivo.'
	   #swagger.parameters['body'] = { in: 'body', required: true, schema: { filial: 1, mes: '2026-11', motivo: 'Nota de entrada lançada com a data errada' } } */
	fechamento.reabrir(req, res);
});

module.exports = router;
