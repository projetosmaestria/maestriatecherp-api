var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var antecipacao = require('../../controllers/financeiro/antecipacao_cartao');

/* Financeiro > Cartões recebidos > Antecipação (CadAntecipaCartao.pas / AntecipaCartoes.pas). Permissões 157.xx. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Antecipação de cartões']
	   #swagger.description = 'Dados para abrir a tela: <b>contas</b> (não caixa, liberadas ao usuário, com os cartões ativos: <code>[{ codigo, nome, filial, cartoes: [{ cartao, nome, taxa }] }]</code>), <b>empresas</b> liberadas, <b>hoje</b>, <b>limites</b>, <b>situacoes</b> e <b>permissoes</b> da tela (consultar, novo, efetuar, alterar, estornar, excluir, relatorios). Exige 157.01.' */
	antecipacao.opcoes(req, res);
});

router.get('/recebiveis', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Antecipação de cartões']
	   #swagger.description = `Recebíveis de cartão (cartao_mvtos) que podem entrar na antecipação: da conta e do cartão, não conciliados e sem antecipação (ou da antecipação informada, ao alterar).<br><br>
	   <b>Exemplo</b>: <code>GET /antecipacao_cartao/recebiveis?conta=3&cartao=1&credito_final=2026-12-31</code>. Responde <code>{ limite, mais, data: [{ codigo, parcela, bruto, taxa, valor_taxa, liquido, lancamento, credito, nsu, autorizacao, documentos, clientes, conciliado, marcado }] }</code>. Exige 157.02 ou 157.04.` */
	/* #swagger.parameters['conta'] = { in: 'query', type: 'integer', required: true, description: 'Conta movimento.' } */
	/* #swagger.parameters['cartao'] = { in: 'query', type: 'integer', required: true, description: 'Cartão da conta (ct_cartao.CARTAO).' } */
	/* #swagger.parameters['antecipacao'] = { in: 'query', type: 'integer', description: 'Código da antecipação sendo alterada (traz também os recebíveis dela, marcados).' } */
	/* #swagger.parameters['lancamento_inicial'] = { in: 'query', type: 'string', description: 'Lançamento de (AAAA-MM-DD). Também lancamento_final, credito_inicial e credito_final.' } */
	/* #swagger.parameters['valor_inicial'] = { in: 'query', type: 'number', description: 'Valor bruto de. Também valor_final.' } */
	antecipacao.recebiveis(req, res);
});

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Antecipação de cartões']
	   #swagger.description = `Listagem das antecipações com os totais do filtro.<br><br>
	   <b>Exemplo</b>: <code>GET /antecipacao_cartao?situacao=todas&periodo=antecipacao&inicial=2026-12-01&final=2026-12-31&limit=50</code>. Responde <code>{ total, resumo: { quantidade, bruto, juros, recebido }, data: [{ codigo, situacao, situacao_texto, conta, conta_nome, cartao, cartao_nome, cadastro, antecipacao, efetivacao, data_final, bruto, total_juros, recebido, valor_juros, valor_desmembramento, historico, observacao, centro, centro_nome, quantidade }] }</code>. Exige 157.01 (limit=-1, exportação, exige também 157.07).` */
	/* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'abertas (padrão), efetuadas ou todas.' } */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Código, histórico, conta, cartão ou centro de custo.' } */
	/* #swagger.parameters['conta'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['cartao'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['periodo'] = { in: 'query', type: 'string', description: 'antecipacao (padrão), cadastro ou efetivacao; com inicial e final (AAAA-MM-DD).' } */
	/* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 250; -1 = todas (até 5000) para exportar.' } */
	/* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{ campo, ordem }]; campos: codigo, situacao, conta, cartao, cadastro, antecipacao, efetivacao, bruto, juros, recebido.' } */
	antecipacao.listar(req, res);
});

router.get('/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Antecipação de cartões']
	   #swagger.description = 'Uma antecipação com os recebíveis, os cadastros (planos, empresas, fornecedores e tipos de pagamento) e os nomes (<b>nomes</b>). 404 quando não existe ou a conta não está liberada. Exige 157.01.' */
	antecipacao.ler(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Antecipação de cartões']
	   #swagger.description = `Inclui uma antecipação em aberto e reserva os recebíveis escolhidos (cartao_mvtos.COD_ANTECIPACAO).<br><br>
	   Body: <b>conta</b>, <b>cartao</b>, <b>data_antecipacao</b> (AAAA-MM-DD), <b>recebiveis</b> (códigos), <b>recebido</b> (valor creditado pelo banco, até o bruto), <b>plano_dinheiro</b>, <b>centro</b> (opcional), pagamento das tarifas/juros: <b>empresa</b>, <b>fornecedor</b>, <b>tipo_pagamento</b>, <b>plano_tarifa</b>; <b>desmembrar</b> (true: os juros de antecipação viram um pagamento separado) com <b>desmembramento</b> { empresa, fornecedor, tipo_pagamento, plano }; <b>observacao</b> (até 500 caracteres).<br>
	   Responde 201 <code>{ message, codigo, antecipacao }</code>, 409 (recebível já usado) ou 422 <code>{ message, erros }</code>. Exige 157.02.` */
	antecipacao.incluir(req, res);
});

router.put('/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Antecipação de cartões']
	   #swagger.description = 'Altera uma antecipação em aberto (o mesmo body da inclusão); os recebíveis que saírem voltam a ficar livres. 409 se já foi efetuada. Exige 157.04.' */
	antecipacao.alterar(req, res);
});

router.post('/:codigo/efetuar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Antecipação de cartões']
	   #swagger.description = `Efetua a antecipação: lança o crédito do valor bruto na conta (conciliado na data da antecipação), gera os pagamentos já baixados das tarifas/juros (um só, ou dois com os juros desmembrados), marca os recebíveis como conciliados e libera a comissão pelo cartão (parâmetro P + ACC).<br>
	   409 se já foi efetuada; 422 se a data da antecipação é futura. Exige 157.03.` */
	antecipacao.efetuar(req, res);
});

router.post('/:codigo/estornar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Antecipação de cartões']
	   #swagger.description = 'Estorna a antecipação efetuada: exclui o crédito e os pagamentos gerados (saldos acertados), volta a antecipação para aberta e os recebíveis para não conciliados, e bloqueia a comissão ainda não paga. 409 se algum lançamento já foi conciliado com o extrato bancário. Exige 157.05.' */
	antecipacao.estornar(req, res);
});

router.delete('/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Antecipação de cartões']
	   #swagger.description = 'Exclui uma antecipação em aberto e libera os recebíveis. 409 se já foi efetuada. Exige 157.06.' */
	antecipacao.excluir(req, res);
});

module.exports = router;
