var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var cartoes = require('../../controllers/financeiro/cartoes_recebidos');

/* Financeiro > Cartões recebidos > Movimento (159) e Conciliação (158) — Cartoes.pas do desktop. */

router.get('/opcoes', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = 'Dados para abrir a tela: <b>contas</b> com cartão ativo (cada uma com os <b>cartoes</b>: codigo = ct_cartao.CODIGO, cartao, nome, tipo D/C, financiamento A/L, taxa, intervalo, parcelas_padrao), <b>empresas</b> liberadas, <b>usar_titulo_original</b> (parâmetro &quot;Permitir baixa múltipla&quot; = N), <b>hoje</b>, <b>mes</b> (início e fim) e <b>limites</b>. Exige 158.01 ou 159.01.' */
	cartoes.opcoes(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = 'Catálogo do filtro avançado: campos, operadores, opções das listas e filtros prontos. Exige 158.01 ou 159.01.' */
	cartoes.filtros(req, res);
});

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = `Lançamentos de cartão (cartao_mvtos) das contas liberadas ao usuário, com os filtros da tela do desktop.<br><br>
	   <b>Exemplo</b>: <code>GET /cartoes_recebidos/?situacao=abertos&lancamento_inicial=2026-12-01&lancamento_final=2026-12-31&limit=25</code>.<br>
	   Responde <code>{ total, data: [{ codigo, situacao, conta, conta_nome, cartao_id, cartao_nome, tipo_cartao, parcela, bruto, taxa, valor_taxa, liquido, lancamento, credito, conciliacao, nsu, autorizacao, controle, historico, titulo, titulos, documento, cliente, cliente_nome, manual, antecipacao, acoes }], resumo: { quantidade, bruto, taxa, liquido } }</code>. Exige 158.01 ou 159.01.` */
	/* #swagger.parameters['situacao'] = { in: 'query', type: 'string', description: 'abertos (padrão), conciliados ou todos.' } */
	/* #swagger.parameters['antecipacao'] = { in: 'query', type: 'string', description: 'sem (padrão), com ou todos.' } */
	/* #swagger.parameters['texto'] = { in: 'query', type: 'string', description: 'Documento do título, NSU, autorização, controle; número também no código e no valor bruto.' } */
	/* #swagger.parameters['conta'] = { in: 'query', type: 'integer', description: 'Conta movimento.' } */
	/* #swagger.parameters['cartao'] = { in: 'query', type: 'integer', description: 'Cartão da conta (ct_cartao.CODIGO).' } */
	/* #swagger.parameters['empresa'] = { in: 'query', type: 'integer', description: 'Empresa dos títulos de origem (sem título: a da conta).' } */
	/* #swagger.parameters['lancamento_inicial'] = { in: 'query', type: 'string', description: 'AAAA-MM-DD. Há também lancamento_final, credito_inicial/final e conciliacao_inicial/final.' } */
	/* #swagger.parameters['valor_inicial'] = { in: 'query', type: 'number', description: 'Valor bruto mínimo (e valor_final, máximo).' } */
	/* #swagger.parameters['nsu'] = { in: 'query', type: 'string', description: 'Parte do NSU (há também autorizacao).' } */
	/* #swagger.parameters['codigos'] = { in: 'query', type: 'string', description: 'Só estes lançamentos (&quot;1,2,3&quot;), sem os demais filtros.' } */
	/* #swagger.parameters['avancado'] = { in: 'query', type: 'string', description: 'Filtro avançado (JSON, ver /cartoes_recebidos/filtros).' } */
	/* #swagger.parameters['ordem'] = { in: 'query', type: 'string', description: 'JSON [{ campo, ordem }]; padrão: código.' } */
	/* #swagger.parameters['offset'] = { in: 'query', type: 'integer' } */
	/* #swagger.parameters['limit'] = { in: 'query', type: 'integer', description: 'Até 500; 0 ou negativo: todos (até 20.000, para exportar).' } */
	cartoes.index(req, res);
});

router.post('/conciliar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = `Concilia os lançamentos (ConciliaCartao.pas): para cada um, crédito do bruto na conta já conciliado na <b>data</b>, a taxa (bruto − líquido) como título a pagar já pago e conciliado, e o cartão marcado como baixado. Tudo ou nada.<br><br>
	   Body: <b>itens</b> [{ codigo, percentual? | liquido? }] (sem os dois, a taxa gravada), <b>data</b>, <b>plano</b> e <b>centro</b> do valor recebido (ou <b>usar_titulo</b>: true para os do título original, só com "Permitir baixa múltipla" = N) e, com taxa, <b>pagamento</b> { fornecedor, plano, centro?, tipo_pagamento, filial }.<br>
	   201 <code>{ message, data, itens: [{ codigo, bruto, percentual, taxa, liquido, mv_conta, ct_pagar }], totais }</code>; 409 <code>{ message, erros }</code> (lançamento já conciliado, antecipado ou fora do alcance); 422 <code>{ message, erros }</code>. Exige 158.02.` */
	cartoes.conciliar(req, res);
});

router.post('/:codigo/estornar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = 'Estorna a conciliação (ppEstornarClick): exclui o crédito na conta e o título da taxa (saldos acertados) e volta o cartão para em aberto. 409 quando está em aberto, é de antecipação ou foi conciliado pela XKEY Conciliação. Exige 158.03.' */
	cartoes.estornar(req, res);
});

router.put('/:codigo/nsu', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = 'Altera o NSU (DOC_CARTAO). Body: <b>nsu</b> (até 20 caracteres). Exige 158.08.' */
	cartoes.alterarNsu(req, res);
});

router.put('/:codigo/autorizacao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = 'Altera o código de autorização. Body: <b>autorizacao</b> (até 20 caracteres). Exige 158.09.' */
	cartoes.alterarAutorizacao(req, res);
});

router.put('/:codigo/cartao', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = 'Troca a conta/cartão do lançamento e das outras parcelas em aberto do mesmo título (taxa do cartão novo, líquido recalculado). Body: <b>cartao</b> (ct_cartao.CODIGO, ativo e de conta liberada). 409 para lançamento conciliado ou antecipado. Exige 158.06.' */
	cartoes.trocarCartao(req, res);
});

router.get('/:codigo/historico', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = 'Histórico do lançamento: alterações, conciliações e estornos, vínculos manuais e lotes da XKEY Conciliação, paginado por offset e limit. 404 fora das contas liberadas. Exige 158.01 ou 159.01 e 065.01.' */
	cartoes.historico(req, res);
});

router.get('/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = 'Um lançamento com os títulos a receber de origem (<b>lista_titulos</b>), as <b>acoes</b> permitidas ({ pode, motivo }) e se foi conciliado pela XKEY Conciliação. 404 fora das contas liberadas. Exige 158.01 ou 159.01.' */
	cartoes.ver(req, res);
});

router.post('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = 'Lançamento feito à mão (CADCARTAO.pas). Body: <b>cartao</b> (ct_cartao.CODIGO), <b>cliente</b>, <b>valor</b>, <b>parcelas</b> (crédito loja: uma linha por parcela), <b>vencimento</b> (primeiro crédito), <b>nsu</b>, <b>autorizacao</b>, <b>historico</b>. 201 <code>{ message, codigos }</code>. Exige 158.05.' */
	cartoes.novo(req, res);
});

router.delete('/:codigo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Financeiro - Cartões recebidos']
	   #swagger.description = 'Exclui um lançamento feito à mão, em aberto. 409 para o gerado pela baixa de um título, conciliado ou antecipado. Exige 158.07.' */
	cartoes.excluir(req, res);
});

module.exports = router;
