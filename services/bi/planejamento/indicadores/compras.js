/*
 * Indicadores de compras do BI > Planejamento estratégico.
 *
 * Nota de compra: nota de entrada não cancelada de transação do tipo compra (transacoes.TIPO 'C' com ENT_SAI 'E'),
 * pela data de entrada (cad_nf.DATA_SAIDA_ENTRADA, com índice), como "compras" em Vendas > Produtos sem movimentação
 * (services/vendas/produtos_sem_movimento.js).
 *
 * Pontualidade: a regra da avaliação de fornecedores (services/compras/avaliacao_fornecedor/coleta.js): previsão =
 * data de recebimento do pedido de compra (sem data, ou igual ao dia do pedido, é pedido sem previsão e não conta);
 * entrega = fim da primeira conferência do recebimento ou, sem ela, a entrada da primeira nota do pedido.
 */
const { n, percentual, somarMeses, um } = require('./apoio');

const VAZIA = '1900-01-01';

/** Notas de compra da empresa com entrada entre :ini e :fim (apelidos nf e t); `juncao` acrescenta um JOIN. */
const notasCompra = (ctx, juncao = '') => `
	  FROM ${ctx.banco('principal')}.cad_nf nf
	  JOIN ${ctx.banco('principal')}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND t.TIPO = 'C' AND t.ENT_SAI = 'E'
	  ${juncao}
	 WHERE nf.FILIAL = :filial AND nf.DATA_SAIDA_ENTRADA BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'`;

/** Pedidos de compra com previsão cuja primeira nota entrou no período: quantos chegaram até a data combinada. */
async function pontualidade(ctx) {
	const pri = ctx.banco('principal');
	const a = await um(ctx, `
		SELECT COUNT(*) AS entregas, IFNULL(SUM(x.entrega <= x.prevista), 0) AS no_prazo
		  FROM (SELECT c.CODIGO, c.DATA_RECEB AS prevista, MIN(n.DATA_SAIDA_ENTRADA) AS entrada,
		               IFNULL((SELECT DATE(MIN(ss.FIM)) FROM ${ctx.banco('xlog')}.separacao_sessao ss
		                        WHERE ss.TIPO_PEDIDO = 'C' AND ss.ORCAMENTO = c.CODIGO AND ss.RESULTADO IN ('I', 'P') AND ss.FIM IS NOT NULL),
		                      MIN(n.DATA_SAIDA_ENTRADA)) AS entrega
		          FROM (SELECT DISTINCT pn.PEDIDO ${notasCompra(ctx, `JOIN ${pri}.pedidos_nf pn ON pn.NF = nf.CODIGO AND pn.COMP_VEND = 'C'`)}) doPeriodo
		          JOIN ${pri}.cad_comp c ON c.CODIGO = doPeriodo.PEDIDO AND c.FILIAL = :filial AND c.DATA_RECEB > '${VAZIA}'
		               AND c.DATA_RECEB <> IF(c.DATA_PEDIDO > '${VAZIA}', c.DATA_PEDIDO, c.DATA_CADASTRO)
		          JOIN ${pri}.pedidos_nf p2 ON p2.PEDIDO = c.CODIGO AND p2.COMP_VEND = 'C'
		          JOIN ${pri}.cad_nf n ON n.CODIGO = p2.NF AND IFNULL(n.CANCELADA, 'N') <> 'S' AND n.DATA_SAIDA_ENTRADA > '${VAZIA}'
		         GROUP BY c.CODIGO, c.DATA_RECEB
		        HAVING entrada BETWEEN :ini AND :fim) x`,
	{ ini: ctx.inicio, fim: ctx.fim });
	return percentual(a.no_prazo, a.entregas);
}

/** Quantidade (unidade base) e valor pago por produto nas notas de compra entre :ini<sufixo> e :fim<sufixo>. */
const compradoPorProduto = (ctx, sufixo) => `
	SELECT mp.PRODUTO, SUM(mp.QUANTIDADE) AS qtd, SUM(mp.TOTAL - mp.VALOR_DESCONTO) AS valor
	${notasCompra(ctx, `JOIN ${ctx.banco('principal')}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND mp.ENT_SAI <> 'S'
	       AND IFNULL(mp.CANCELADA, 'N') <> 'S' AND mp.QUANTIDADE > 0`).replace(':ini', `:ini${sufixo}`).replace(':fim', `:fim${sufixo}`)}
	 GROUP BY mp.PRODUTO`;

/**
 * Variação do custo de compra: para os produtos comprados no período e também no mesmo período do mês anterior,
 * valor pago no período ÷ (quantidade do período × preço médio do período anterior) − 1.
 */
async function variacaoCusto(ctx) {
	const a = await um(ctx, `
		SELECT IFNULL(SUM(atual.valor), 0) AS pago, IFNULL(SUM(atual.qtd * anterior.valor / anterior.qtd), 0) AS pelo_anterior
		  FROM (${compradoPorProduto(ctx, 1)}) atual
		  JOIN (${compradoPorProduto(ctx, 2)}) anterior ON anterior.PRODUTO = atual.PRODUTO AND anterior.qtd > 0 AND anterior.valor > 0`,
	{ ini1: ctx.inicio, fim1: ctx.fim, ini2: somarMeses(ctx.inicio, -1), fim2: somarMeses(ctx.fim, -1) });
	return n(a.pelo_anterior) > 0 ? (n(a.pago) / n(a.pelo_anterior) - 1) * 100 : null;
}

module.exports = [
	{
		chave: 'pontualidade_fornecedores', nome: 'Pontualidade dos fornecedores', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'PROCESSOS', area: 'Compras',
		origem: 'Pedidos de compra com data de recebimento prevista, conferência do recebimento e notas de entrada',
		formula: 'Pedidos recebidos até a data combinada ÷ pedidos recebidos no período (pela primeira entrega de cada pedido)',
		calculo: pontualidade,
	},
	{
		chave: 'variacao_custo_compra', nome: 'Variação do custo de compra', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'FINANCEIRA', area: 'Compras',
		origem: 'Itens das notas de entrada de compra',
		formula: 'Valor pago no período ÷ valor das mesmas quantidades pelo preço médio do mesmo período do mês anterior − 1 (produtos comprados nos dois períodos)',
		calculo: variacaoCusto,
	},
	{
		chave: 'sugestoes_compra_no_prazo', nome: 'Sugestões de compra atendidas no prazo', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'PROCESSOS', area: 'Compras',
		origem: 'Necessidade de compra e pedidos de compra',
		formula: 'Sugestões que viraram pedido em até 2 dias ÷ sugestões',
		calculo: null,
		pendente: 'A sugestão da Necessidade de compra é calculada na hora e não fica gravada com a data em que apareceu; sem esse registro não dá para medir em quantos dias virou pedido',
	},
];
