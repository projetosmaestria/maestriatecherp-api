var express = require('express');
var router = express.Router();
var verificarjwt = require('../../middlewares/verificarjwt');
var comissoes = require('../../controllers/vendas/comissao_gerenciador');

router.get('/', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = `Comissões a pagar (principal.comis_pgto), uma por faturamento × vendedor (TIPO_PGTO_COMIS = F) ou por parcela a receber (P),
	   com os totais dos filtrados (base, %, comissão e paga).<br><br>
	   <b>Filtros:</b> vendedor (0 = todos; sem 072.02 só o próprio usuário e outro responde 403), filial, liberado (S/N), pago (S/N),
	   tipo_data (cadastro, vencimento, liberacao, pagamento, pagamento_titulo) com data_inicial/data_final, faturamento (número), parcela,
	   base (efetiva | venda; sem 072.05 sempre venda), texto (cliente ou número do faturamento), avancado (JSON do filtro avançado; 422 se inválido),
	   colunas, ordem, offset, limit e somente_total=1.<br><br>Sem 072.04 (dados restritos), série/número, transação, %, comissão e paga vêm vazios e o
	   vencimento fica no mês corrente. Só as empresas liberadas ao usuário. Exige 072.01 (403).` */
	comissoes.index(req, res);
});

router.get('/filtros', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = 'Catálogo do filtro avançado (campos, operadores, opções e filtros prontos); os campos restritos só com 072.04.' */
	comissoes.filtros(req, res);
});

router.get('/pagamento/preparar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = 'Valores iniciais do &quot;Gerar pagamento&quot; (ids=1,2,3): fornecedor, plano, centro de custo, projeto e atividade da comissão no cadastro do colaborador, empresa, tipo de pagamento padrão (REC_PADRAO), competência, total, bloqueios e pendências. Exige 072.01 e 072.03.' */
	comissoes.preparar(req, res);
});

router.post('/pagamento', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = `Gera o pagamento das comissões de um vendedor: títulos no contas a pagar (em aberto, pela alçada), vínculo em contas_comis e
	   COMIS_PAGA = COMISSAO, DATA_PGTO = hoje, tudo numa transação. <b>Corpo:</b> ids, filial, fornecedor, plano, centro_custo, projeto, atividade,
	   serie, competencia (MM/AAAA), historico, documento, tipo_pagamento, parcelas [{ valor, vencimento, documento, tipo_pagamento }] ou
	   quantidade/dias_primeira/intervalo, dividir (projeto, atividade, centro_custo). Sem fornecedor/plano (nem no colaborador) ou com dados inválidos: 422
	   com a lista; comissão paga ou bloqueada: 409; fora das empresas liberadas: 404. Exige 072.03 (403). Registrado no log de auditoria.` */
	comissoes.gerarPagamento(req, res);
});

router.get('/estorno', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = 'O pagamento inteiro que o estorno vai desfazer (ids= comissões ou titulos= títulos a pagar): todos os títulos e todas as comissões ligados entre si, com o motivo de cada título que não pode ser excluído. Exige 072.01.' */
	comissoes.analisarEstorno(req, res);
});

router.post('/estorno', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = `Estorna o pagamento (tudo ou nada): exclui os títulos a pagar e volta as comissões para "sem pagamento". <b>Corpo:</b> ids ou
	   titulos, e confirmar (os títulos mostrados na confirmação; se o pagamento mudou, 409). Título baixado, em remessa ou com lançamento em conta: 409.
	   Exige 072.03 e 115.04 (403). Registrado no log de auditoria.` */
	comissoes.estornar(req, res);
});

router.get('/contas_receber_vendedor', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = `"Contas a receber do vendedor" do relatório de comissões (desktop RelComiss): títulos a receber dos clientes ligados ao
	   vendedor pelo CPF (só os dígitos; CPF vazio ou zerado não liga). <b>Filtros:</b> vendedores (códigos separados por vírgula; sem 072.02 só o
	   próprio usuário e outro responde 403), situacao (pendentes [padrão], recebidos, perdidos, caucao, cartorio, todos), lancamento_inicio/fim,
	   vencimento_inicio/fim e recebimento_inicio/fim (AAAA-MM-DD). Até 5.000 títulos (limite_excedido). Só as empresas liberadas ao usuário.
	   Exige 072.01, 072.04 e 102.01 (403).` */
	comissoes.contasReceberVendedor(req, res);
});

router.get('/titulo_pagar/:ids', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = 'Comissões pagas pelos títulos a pagar informados (Pagamentos > Mais ações > Comissões deste título). Exige 072.01.' */
	comissoes.doTituloPagar(req, res);
});

router.post('/liberar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = 'Libera à mão as comissões { ids } (LIBERADO = S, DATA_LIB = hoje, TIPO_LIB = M), tudo ou nada: alguma com pagamento gerado responde 409. Exige 072.03 e 072.04 (403). Registrado no log de auditoria.' */
	comissoes.liberar(req, res);
});

router.post('/bloquear', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = 'Bloqueia à mão as comissões { ids } (LIBERADO = N, TIPO_LIB = M), tudo ou nada: alguma com pagamento gerado responde 409. Exige 072.03 e 072.04 (403). Registrado no log de auditoria.' */
	comissoes.bloquear(req, res);
});

router.post('/ajustar', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = 'Ajusta o valor da comissão: { ids, percentual } aplica o % sobre a base efetiva; { itens: [{ id, comissao, base? }] } grava os valores. Só sem pagamento gerado (409). Exige 072.03 e 072.04 (403); valores inválidos: 422. Registrado no log de auditoria.' */
	comissoes.ajustar(req, res);
});

router.get('/:id/itens', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = `Comissões por item (desktop "Comissões dos produtos/serviços"): abas produtos e serviços com base, %, comissão e total
	   (total só com 072.07), a origem pela linha (faturamento: comis_ger; pedido: comis_gerorca, quando os itens da nota vieram do pedido), os limites
	   (base dos itens e, com LIMIT_COMIS = S, a base menos a comissão dos outros vendedores), as comissões a pagar que a gravação muda (alvos) e a
	   diferença entre a comissão de hoje e a soma dos itens. Comissão por parcela com itens só da nota inteira: alvos = parcelas sem pagamento
	   (redistribui = true) e mantidas = parcelas com o pagamento gerado, que ficam como estão. editavel = false com o motivo (sem itens, dividida por
	   cartão/baixa parcial, pagamento gerado; todas as parcelas pagas). Fora das empresas liberadas ou de outro vendedor sem 072.02: 404. Exige 072.01 e 072.04 (403).` */
	comissoes.itens(req, res);
});

router.get('/:id/itens/regra', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = 'Recalcular pela regra: por item, a regra de comissão de hoje, a base, o % e a comissão antes e depois, calculados como o Gerador de comissões do SAX desktop (docs/comissoes/motor_calculo.md). recalculo.aplicavel = false com o motivo (transação sem comissão, nota cancelada, nenhum vendedor comissionado); avisos (faixa de valores, empate de regras, crédito ao cliente); erros = limites que a gravação recusaria. Só calcula: grava com PUT /:id/itens e regra = true. Exige 072.01 e 072.04.' */
	comissoes.itensRegra(req, res);
});

router.put('/:id/itens', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = `Grava as comissões por item. <b>Corpo:</b> itens [{ chave, comissao | percentual }] (edição manual) ou regra = true com
	   esperado [{ chave, base, comissao }] (Recalcular pela regra: o servidor calcula de novo e grava base e comissão de cada item; se o cálculo mudou
	   desde a tela, 409; transação sem comissão ou nota cancelada, 422), confirmar
	   (códigos das comissões a pagar mostradas em "alvos"; se mudaram, 409) e confirmar_diferenca (true quando a tela mostrou a diferença). Limites:
	   % até 100, valor até a base do item, total de cada aba até a base (com LIMIT_COMIS = S, menos a comissão dos outros vendedores): 422 com a lista.
	   Item com várias linhas: o valor é dividido pela base de cada uma. Sobre pedido, vale para a cópia do item em todas as notas do pedido. As comissões
	   a pagar passam a ser a soma dos itens (negativa na devolução) e os totais do vendedor (vend_nf/vend_orca) são atualizados, tudo numa transação.
	   Pagamento gerado em alguma comissão afetada: 409, exceto na comissão por parcela com itens só da nota inteira, em que o novo total da nota menos
	   o já pago vai para as parcelas sem pagamento, na proporção da base (todas pagas: 409; o restante com o sinal trocado: 422). Exige 072.03 e 072.04 (403). Registrado no log de auditoria.` */
	comissoes.gravarItens(req, res);
});

router.get('/:id/resumo', verificarjwt, (req, res) => {
	/* #swagger.tags = ['Vendas - Gerenciador de comissões']
	   #swagger.description = 'Prévia da comissão: faturamento, título a receber, itens da comissão (comis_ger; total só com 072.07) e títulos a pagar gerados. Sem 072.04, faturamento e itens voltam bloqueados. Fora das empresas liberadas ou de outro vendedor sem 072.02: 404. Exige 072.01.' */
	comissoes.resumo(req, res);
});

module.exports = router;
