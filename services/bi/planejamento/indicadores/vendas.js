/*
 * Indicadores de vendas: faturamento, pedidos e orçamentos.
 *
 * Faturamento: a base de apoio.js (mesma regra dos painéis de vendas do BI, controllers/vendas/painel_vendas.js e
 * devolucoes_bi.js). Pedidos e orçamentos: principal.cad_orca com TIPO '1' (orçamento que vira pedido ao ser aprovado),
 * como o painel de vendas conta os orçamentos; aprovado = DATA_APROV preenchida; cancelados (CA) e reprovados (RE)
 * ficam de fora. Situações em controllers/vendas/pedido_venda.js (FP faturado parcial, FI faturado).
 * Nota × pedido: principal.pedidos_nf com COMP_VEND 'V' (venda).
 * Datas vazias do desktop são 1899-12-30: toda comparação de data usa "> '1900-01-01'".
 */
const { dev, n, dividir, percentual, um, notas, faturamento } = require('./apoio');

/** Pedidos aprovados no período (apelido c). A data de aprovação tem índice. */
const pedidosAprovados = (ctx) => `
	  FROM ${ctx.banco('principal')}.cad_orca c
	 WHERE c.FILIAL = :filial AND c.TIPO = '1' AND c.DATA_APROV BETWEEN :inicio AND :fim AND c.SITUACAO NOT IN ('CA', 'RE')`;

/** Orçamentos cadastrados no período (apelido c), como a conversão do painel de vendas. A data de cadastro tem índice. */
const orcamentosDoPeriodo = (ctx) => `
	  FROM ${ctx.banco('principal')}.cad_orca c
	 WHERE c.FILIAL = :filial AND c.TIPO = '1' AND c.DATA_CADASTRO BETWEEN :inicio AND :fim`;

/**
 * Pedidos com nota de venda emitida no período (tabela derivada: pedido e a data da última nota dele no período).
 * Só as notas de venda da base do BI (as devoluções não contam).
 */
const pedidosFaturados = (ctx) => `
	SELECT pn.PEDIDO AS pedido, MAX(x.DATA_EMISSAO) AS ultima_nota
	  FROM (SELECT DISTINCT nf.CODIGO, nf.DATA_EMISSAO ${notas(ctx)} AND NOT ${dev.DEVOLUCAO()}) x
	  JOIN ${ctx.banco('principal')}.pedidos_nf pn ON pn.NF = x.CODIGO AND pn.COMP_VEND = 'V'
	 GROUP BY pn.PEDIDO`;

const periodo = (ctx) => ({ ini: ctx.inicio, fim: ctx.fim });

async function receitaLiquida(ctx) {
	const f = await faturamento(ctx);
	return f.notas ? f.receita_liquida : null;
}

async function entradaPedidos(ctx) {
	const a = await um(ctx, `SELECT COUNT(*) AS pedidos, IFNULL(SUM(c.TOTAL_GERAL), 0) AS valor ${pedidosAprovados(ctx)}`);
	return n(a.pedidos) ? n(a.valor) : null;
}

/** Como o lucro e a margem do painel de vendas: receita (produtos e serviços menos descontos) menos o custo médio dos itens. */
async function margemBruta(ctx) {
	const f = await faturamento(ctx);
	return f.receita > 0 ? percentual(f.receita - f.custo, f.receita) : null;
}

/** Sobre a receita líquida (sem ICMS e ISS). Comissões e fretes de venda não estão ligados à nota e não entram. */
async function margemContribuicao(ctx) {
	const f = await faturamento(ctx);
	return f.receita_liquida > 0 ? percentual(f.receita_liquida - f.custo, f.receita_liquida) : null;
}

/** Custo dos produtos das notas (quantidade × custo médio do item, como o CMV do DRE) sobre a receita líquida. */
async function custoProducaoSobreReceita(ctx) {
	const f = await faturamento(ctx);
	if (!(f.receita_liquida > 0)) return null;
	const a = await um(ctx, `SELECT IFNULL(SUM(${dev.assinado('(mp.QUANTIDADE * mp.CUSTO_MEDIO)')}), 0) AS custo ${notas(ctx, { itens: true })}`, periodo(ctx));
	return percentual(a.custo, f.receita_liquida);
}

/** Dias entre a aprovação do pedido e cada nota de venda dele emitida no período (nota antes da aprovação conta 0). */
async function prazoPedidoEntrega(ctx) {
	const pri = ctx.banco('principal');
	const a = await um(ctx, `
		SELECT AVG(GREATEST(DATEDIFF(x.DATA_EMISSAO, c.DATA_APROV), 0)) AS dias
		  FROM (SELECT DISTINCT nf.CODIGO, nf.DATA_EMISSAO ${notas(ctx)} AND NOT ${dev.DEVOLUCAO()}) x
		  JOIN ${pri}.pedidos_nf pn ON pn.NF = x.CODIGO AND pn.COMP_VEND = 'V'
		  JOIN ${pri}.cad_orca c ON c.CODIGO = pn.PEDIDO AND c.DATA_APROV > '1900-01-01'`, periodo(ctx));
	return a.dias === null || a.dias === undefined ? null : n(a.dias);
}

/**
 * OTIF: o sistema não guarda a data em que a mercadoria chegou; "entregue" aqui é faturado. Entram os pedidos totalmente
 * faturados (FI) cuja última nota saiu no período e que têm previsão de entrega; no prazo = última nota até a previsão.
 */
async function entregasPrazoCompletas(ctx) {
	const a = await um(ctx, `
		SELECT COUNT(*) AS pedidos, SUM(f.ultima_nota <= c.PREVISAO_ENTREGA) AS no_prazo
		  FROM (${pedidosFaturados(ctx)}) f
		  JOIN ${ctx.banco('principal')}.cad_orca c ON c.CODIGO = f.pedido AND c.SITUACAO = 'FI' AND c.PREVISAO_ENTREGA > '1900-01-01'`, periodo(ctx));
	return percentual(a.no_prazo, a.pedidos);
}

/** Pedidos com nota no período em que nenhum item de produto ficou com quantidade faturada menor que a pedida. */
async function pedidosAtendidosCompletos(ctx) {
	const pri = ctx.banco('principal');
	const a = await um(ctx, `
		SELECT COUNT(*) AS pedidos,
		       SUM(NOT EXISTS (SELECT 1 FROM ${pri}.pro_orca p WHERE p.ORCAMENTO = f.pedido AND p.QTDE_FATURADA < p.QUANTIDADE)) AS completos
		  FROM (${pedidosFaturados(ctx)}) f
		  JOIN ${pri}.cad_orca c ON c.CODIGO = f.pedido`, periodo(ctx));
	return percentual(a.completos, a.pedidos);
}

/** Mesma regra do painel de vendas: orçamentos cadastrados no período que já foram aprovados. */
async function conversaoOrcamentos(ctx) {
	const a = await um(ctx, `SELECT COUNT(*) AS criados, SUM(c.DATA_APROV > '1900-01-01') AS aprovados ${orcamentosDoPeriodo(ctx)}`);
	return percentual(a.aprovados, a.criados);
}

/** Itens de produto dos pedidos aprovados no período que têm preço de tabela gravado (sem ele não há com o que comparar). */
async function descontoMedio(ctx) {
	const a = await um(ctx, `
		SELECT SUM(p.QUANTIDADE * p.UNITARIO - p.DESCONTO) AS praticado, SUM(p.QUANTIDADE * p.PRECO_TABELA) AS tabela
		  FROM ${ctx.banco('principal')}.pro_orca p
		 WHERE p.PRECO_TABELA > 0 AND p.ORCAMENTO IN (SELECT c.CODIGO ${pedidosAprovados(ctx)})`);
	return n(a.tabela) > 0 ? (1 - n(a.praticado) / n(a.tabela)) * 100 : null;
}

/** Vendedores = os que cadastraram orçamento no período (o vendedor do orçamento). */
async function orcamentosPorVendedor(ctx) {
	const a = await um(ctx, `SELECT COUNT(*) AS orcamentos, COUNT(DISTINCT IF(c.VENDEDOR > 0, c.VENDEDOR, NULL)) AS vendedores ${orcamentosDoPeriodo(ctx)}`);
	return dividir(a.orcamentos, a.vendedores);
}

async function valorMedioPedido(ctx) {
	const a = await um(ctx, `SELECT COUNT(*) AS pedidos, IFNULL(SUM(c.TOTAL_GERAL), 0) AS valor ${pedidosAprovados(ctx)}`);
	return dividir(a.valor, a.pedidos);
}

/** Produtos diferentes por pedido aprovado no período (pedido só de serviços conta zero). */
async function itensPorPedido(ctx) {
	const a = await um(ctx, `
		SELECT COUNT(*) AS pedidos, IFNULL(SUM((SELECT COUNT(DISTINCT p.PRODUTO) FROM ${ctx.banco('principal')}.pro_orca p WHERE p.ORCAMENTO = c.CODIGO)), 0) AS itens
		${pedidosAprovados(ctx)}`);
	return dividir(a.itens, a.pedidos);
}

async function propostasEnviadas(ctx) {
	const a = await um(ctx, `SELECT COUNT(*) AS orcamentos ${orcamentosDoPeriodo(ctx)}`);
	return n(a.orcamentos);
}

module.exports = [
	{
		chave: 'receita_liquida', nome: 'Receita líquida', unidade: 'moeda', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Diretoria',
		origem: 'Notas fiscais de venda e de devolução de venda',
		formula: 'Produtos e serviços faturados menos os descontos, as devoluções e o ICMS e o ISS destacados nas notas',
		calculo: receitaLiquida,
	},
	{
		chave: 'entrada_pedidos', nome: 'Entrada de pedidos', unidade: 'moeda', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas',
		origem: 'Pedidos de venda aprovados',
		formula: 'Soma do total dos pedidos aprovados no período (sem os cancelados)',
		calculo: entradaPedidos,
	},
	{
		chave: 'margem_contribuicao', nome: 'Margem de contribuição', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Vendas',
		origem: 'Notas fiscais de venda: valor e custo médio dos itens',
		formula: '(Receita líquida − custo dos produtos e serviços vendidos) ÷ receita líquida',
		calculo: margemContribuicao,
	},
	{
		chave: 'margem_bruta', nome: 'Margem bruta', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Comercial',
		origem: 'Notas fiscais de venda: valor e custo médio dos itens',
		formula: '(Receita das vendas − custo da mercadoria e dos serviços vendidos) ÷ receita das vendas',
		calculo: margemBruta,
	},
	{
		chave: 'custo_producao_sobre_receita', nome: 'Custo de produção sobre a receita', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Produção',
		origem: 'Custo médio dos produtos nas notas fiscais de venda e faturamento',
		formula: 'Custo dos produtos vendidos ÷ receita líquida',
		calculo: custoProducaoSobreReceita,
	},
	{
		chave: 'prazo_pedido_entrega', nome: 'Prazo do pedido à entrega', unidade: 'dias', sentido: 'MENOR', perspectiva: 'CLIENTES', area: 'Produção',
		origem: 'Data de aprovação do pedido e data da nota fiscal',
		formula: 'Média de dias entre a aprovação do pedido e as notas fiscais dele emitidas no período',
		calculo: prazoPedidoEntrega,
	},
	{
		chave: 'entregas_prazo_completas', nome: 'Entregas no prazo e completas (OTIF)', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Diretoria',
		origem: 'Pedidos com previsão de entrega e as notas fiscais deles',
		formula: 'Pedidos totalmente faturados até a previsão de entrega ÷ pedidos totalmente faturados no período que têm previsão de entrega',
		calculo: entregasPrazoCompletas,
	},
	{
		chave: 'conversao_orcamentos', nome: 'Conversão de orçamentos', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas',
		origem: 'Orçamentos e pedidos de venda',
		formula: 'Orçamentos do período que foram aprovados ÷ orçamentos cadastrados no período',
		calculo: conversaoOrcamentos,
	},
	{
		chave: 'desconto_medio', nome: 'Desconto médio concedido', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'FINANCEIRA', area: 'Vendas',
		origem: 'Itens dos pedidos aprovados (preço de tabela × preço praticado)',
		formula: '1 − valor praticado ÷ valor pelo preço de tabela, nos itens com preço de tabela',
		calculo: descontoMedio,
	},
	{
		chave: 'orcamentos_por_vendedor', nome: 'Orçamentos emitidos por vendedor', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas',
		origem: 'Orçamentos de venda',
		formula: 'Orçamentos cadastrados no período ÷ vendedores que cadastraram orçamento no período',
		calculo: orcamentosPorVendedor,
	},
	{
		chave: 'pedidos_atendidos_completos', nome: 'Pedidos atendidos completos', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Logística',
		origem: 'Itens pedidos × itens faturados',
		formula: 'Pedidos com nota no período e todos os itens faturados por inteiro ÷ pedidos com nota no período',
		calculo: pedidosAtendidosCompletos,
	},
	{
		chave: 'valor_medio_pedido', nome: 'Valor médio por pedido', unidade: 'moeda', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas',
		origem: 'Pedidos de venda aprovados',
		formula: 'Valor dos pedidos aprovados no período ÷ número de pedidos',
		calculo: valorMedioPedido,
	},
	{
		chave: 'itens_por_pedido', nome: 'Itens diferentes por pedido', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas',
		origem: 'Itens dos pedidos aprovados',
		formula: 'Média de produtos diferentes por pedido aprovado no período',
		calculo: itensPorPedido,
	},
	{
		chave: 'ruptura_pedidos', nome: 'Falta de produto (ruptura)', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Compras',
		origem: 'Itens pedidos sem saldo',
		formula: 'Itens cortados por falta ÷ itens pedidos',
		calculo: null,
		pendente: 'O pedido não registra o corte de um item nem o motivo (falta de saldo): só dá para saber o que ainda não foi faturado',
	},
	{
		chave: 'propostas_enviadas', nome: 'Propostas enviadas', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas',
		origem: 'Orçamentos de venda',
		formula: 'Orçamentos cadastrados no período',
		calculo: propostasEnviadas,
	},
];
