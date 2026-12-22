var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var transferir = require('../../controllers/financeiro/transferir_plano');

/* Financeiro > Movimento de contas > Transferir plano financeiro (u_transferemovimentocontas.pas). Todas exigem 125.01. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transferir plano financeiro']
	   #swagger.description = 'Dados para abrir a tela: <b>empresas</b> liberadas ao usuário, <b>limite</b> de registros por vez e <b>padroes</b> (período do primeiro dia do mês até hoje). Exige 125.01.' */
	transferir.opcoes(req, res);
});

router.post('/previa', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transferir plano financeiro']
	   #swagger.description = `Mostra, sem gravar, os recebimentos, pagamentos e lançamentos de conta que passariam do plano financeiro de origem para o de destino. O período vale para a data de lançamento dos títulos e a data do movimento dos lançamentos.<br><br>
	   Cada item traz o <b>estado</b> (muda, ignorado ou desmarcado) e o <b>motivo</b> quando fica de fora: rateio, título descontado, título de nota fiscal sem 141.04/143.04, conta não liberada ou lançamento que pagou títulos que não mudam. Com <b>junto</b> (padrão), o lançamento da baixa acompanha o título quando também está no plano de origem.<br><br>
	   Responde <code>{ origem, destino, resumo, esperado, avisos, bloqueios, permissoes_faltando, itens }</code>; <b>esperado</b> é o que a gravação confere. 422 com destino inativo ou titular, planos iguais ou mais de 5.000 registros. Exige 125.01.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { origem: 26, destino: 33, data_inicial: '2026-12-01', data_final: '2026-12-22', filial: 1, cliente: 0, fornecedor: 0, tipos: ['R', 'P', 'L'], situacao_receber: 'todos', situacao_pagar: 'todos', conciliacao: 'todos', natureza: 'todos', junto: true, desmarcados: { R: [], P: [], L: [] } } } */
	transferir.previa(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transferir plano financeiro']
	   #swagger.description = `Transfere o plano financeiro numa transação única (tudo ou nada). O corpo é o mesmo da prévia, com o <b>esperado</b> devolvido por ela. Só o plano financeiro muda: valores, baixas, saldos e conciliação ficam como estão. Cada registro ganha uma linha no histórico de alterações.<br><br>
	   409 quando algum registro mudou desde a prévia e 403 quando um pagamento em aberto passa do teto de gastos do plano de destino (nada é gravado). Responde <code>{ message, total, recebimentos, pagamentos, lancamentos }</code>. Exige 125.01.` */
	/* #swagger.parameters['body'] = { in: 'body', required: true, schema: { origem: 26, destino: 33, data_inicial: '2026-12-01', data_final: '2026-12-22', tipos: ['R', 'P', 'L'], junto: true, desmarcados: { R: [], P: [], L: [] }, esperado: { R: [101], P: [202], L: [303], valores: { R: 100, P: 50, L: 50 } } } } */
	transferir.efetivar(req, res);
});

module.exports = router;
