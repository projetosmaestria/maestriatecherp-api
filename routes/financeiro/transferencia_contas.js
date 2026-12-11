var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var transferencia = require('../../controllers/financeiro/transferencia_contas');

/* Financeiro > Movimentação > Efetuar transferência de valores (TRANSFERENCIAS.pas). Todas exigem 125.01. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transferência entre contas']
	   #swagger.description = 'Dados para abrir a tela: <b>plano_padrao</b> (plano financeiro do parâmetro TRANSFERENCIAS, só se for operacional e ativo, senão null), <b>hoje</b> (AAAA-MM-DD) e <b>limites</b> (historico, valor). Exige 125.01.' */
	transferencia.opcoes(req, res);
});

router.get('/contas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transferência entre contas']
	   #swagger.description = `Contas movimento que podem entrar numa transferência: não caixa (TIPO_CONTA diferente de C), ativas, liberadas ao usuário em Contas do colaborador e das empresas liberadas. Cada conta traz os saldos do sistema e conciliado.<br><br>
	   <b>Exemplo</b>: <code>GET /transferencia_contas/contas?texto=sicredi&limit=30</code>. "12," busca o código exato. Responde <code>{ total, data: [{ codigo, nome, filial, tipo_conta, tipo_nome, banco, agencia, numero, saldo_sistema, saldo_conciliado }] }</code>. Exige 125.01.` */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Parte do nome, banco, agência, conta ou titular; &quot;12,&quot; para o código exato.' } */
	/* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular. Padrão: 0.' } */
	/* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade por página (até 100). Padrão: 30.' } */
	transferencia.contas(req, res);
});

router.get('/contas/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transferência entre contas']
	   #swagger.description = 'Uma conta movimento com os saldos (404 quando não existe ou não está liberada ao usuário). Exige 125.01.' */
	transferencia.conta(req, res);
});

router.get('/historicos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transferência entre contas']
	   #swagger.description = 'Históricos padrão do financeiro (tabela historic), para preencher o histórico da transferência. Aceita texto, offset e limit. Responde <code>{ total, data: [{ codigo, descricao }] }</code>. Exige 125.01.' */
	transferencia.historicos(req, res);
});

router.get('/recibo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transferência entre contas']
	   #swagger.description = 'Dados do recibo de uma transferência gravada, pelos códigos dos dois lançamentos (<b>debito</b> e <b>credito</b> em mv_conta). 404 quando os lançamentos não formam uma transferência ou o usuário não vê as contas. Exige 125.01.' */
	transferencia.recibo(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Transferência entre contas']
	   #swagger.description = `Faz a transferência: lançamento de saída na conta de origem e de entrada na de destino (mv_conta), com os saldos das duas contas acertados, numa transação só.<br><br>
	   Body: <b>origem</b>, <b>destino</b> (códigos das contas), <b>valor</b>, <b>data</b> (AAAA-MM-DD), <b>plano</b> (plano financeiro operacional e ativo), <b>centro</b> (opcional), <b>historico</b> (opcional, até 250 caracteres; em branco, cada lado diz a outra conta) e <b>conciliar</b> (true: os dois lançamentos já nascem conciliados na data).<br>
	   Responde 201 <code>{ message, debito, credito, valor, data, conciliado, origem, destino }</code> (contas com os saldos novos) ou 422 <code>{ message, erros }</code>. Exige 125.01.` */
	transferencia.transferir(req, res);
});

module.exports = router;
