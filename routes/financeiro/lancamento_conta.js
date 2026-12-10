var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var lancamento = require('../../controllers/financeiro/lancamento_conta');

/* Financeiro > Movimento de contas > Novo lançamento (CADMOVCONTAS.pas). Todas exigem 120.02. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Novo lançamento de conta']
	   #swagger.description = 'Dados para abrir a tela: <b>hoje</b> (AAAA-MM-DD), <b>competencia</b> (MM/AAAA de hoje), <b>limites</b> (historico, valor), <b>tipos</b> (C e D), <b>permissoes</b> (<code>alterar_data</code> 120.11, <code>conciliar</code> 120.06, <code>meses_anteriores</code> 120.12) e <b>projetos</b> (módulo de projetos ativo). Exige 120.02.' */
	lancamento.opcoes(req, res);
});

router.get('/contas', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Novo lançamento de conta']
	   #swagger.description = `Contas movimento que podem receber o lançamento: não caixa (TIPO_CONTA diferente de C), ativas, liberadas ao usuário em Contas do colaborador e das empresas liberadas, com os saldos do sistema e conciliado.<br><br>
	   <b>Exemplo</b>: <code>GET /lancamento_conta/contas?texto=sicredi&limit=30</code>. "12," busca o código exato. Responde <code>{ total, data: [{ codigo, nome, filial, tipo_conta, tipo_nome, banco, agencia, numero, saldo_sistema, saldo_conciliado }] }</code>. Exige 120.02.` */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Parte do nome, banco, agência, conta ou titular; &quot;12,&quot; para o código exato.' } */
	/* #swagger.parameters['offset'] = { in: 'query', type: 'integer', description: 'Quantos registros pular. Padrão: 0.' } */
	/* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Quantidade por página (até 100). Padrão: 30.' } */
	lancamento.contas(req, res);
});

router.get('/contas/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Novo lançamento de conta']
	   #swagger.description = 'Uma conta movimento com os saldos (404 quando não existe ou não está liberada ao usuário). Exige 120.02.' */
	lancamento.conta(req, res);
});

router.get('/historicos', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Novo lançamento de conta']
	   #swagger.description = 'Históricos padrão do financeiro (tabela historic). Aceita texto, offset e limit. Responde <code>{ total, data: [{ codigo, descricao }] }</code>. Exige 120.02.' */
	lancamento.historicos(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Novo lançamento de conta']
	   #swagger.description = `Grava um lançamento direto na conta movimento (mv_conta com LANCAMENTO_DIRETO = S) e acerta o saldo da conta, numa transação só.<br><br>
	   Body: <b>conta</b>, <b>tipo</b> (C = crédito/entrada, D = débito/saída), <b>valor</b>, <b>data</b> (AAAA-MM-DD; diferente de hoje exige 120.11), <b>competencia</b> (MM/AAAA; em branco, a da data), <b>plano</b> (operacional e ativo), <b>centro</b>, <b>projeto</b> e <b>atividade</b> (opcionais; projeto só com o módulo ativo), <b>historico</b> (até 250 caracteres; em branco, o nome do plano) e <b>conciliar</b> (true: já nasce conciliado na data, exige 120.06; sem a 120.12, só no mês atual ou adiante).<br>
	   Responde 201 <code>{ message, id, tipo, valor, data, competencia, conciliado, historico, conta, plano, centro, projeto, atividade }</code> (conta com os saldos novos), 403 <code>{ message, permissao }</code> ou 422 <code>{ message, erros }</code>. Exige 120.02.` */
	lancamento.lancar(req, res);
});

module.exports = router;
