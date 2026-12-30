/*
 * Indicadores financeiros do BI > Planejamento estratégico: caixa, prazos, inadimplência e cobrança.
 *
 * Regras reaproveitadas:
 *   - título que vale: o que não foi agrupado em outro (AGRUP_DESTINO = 0), como em services/financeiro/fluxo_caixa.js
 *     (condicoesTitulo) e controllers/financeiro/analise_contas_receber.js;
 *   - título pendente: sem data de pagamento (analise_contas_receber.js);
 *   - recebido e pago no período: o realizado do Fluxo de caixa (services/financeiro/fluxo_caixa.js, o mesmo do
 *     Dashboard Financeiro): valor pago na data do pagamento, com os cartões entrando na data do crédito;
 *   - estoque numa data: o saldo atual dos setores menos as entradas e mais as saídas registradas depois dela
 *     (controllers/compra/evolucao_estoque.js), na unidade base (services/estoque/unidades.js);
 *   - contato de cobrança: o histórico de cobrança do título (financeiro.hist_cob, gravado em Recebimentos >
 *     Cobranças e pelo desktop).
 *
 * A empresa dos títulos é a do próprio título (FILIAL); a do estoque é a do setor; a dos cartões, a da conta.
 */
const { n, dividir, percentual, somarDias, diasDoPeriodo, um, umaVez, faturamento } = require('./apoio');
const unidadesEstoque = require('../../../estoque/unidades');

const PENDENTE_DRE = 'Depende do modelo de DRE que cada empresa monta: falta indicar, no modelo da empresa, qual linha é o resultado usado pelo indicador';

const SEM_DATA = (c) => `(${c} IS NULL OR ${c} <= '1900-01-01')`;
const hojeLocal = () => {
	const d = new Date();
	return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Título em aberto na data :corte (lançado até ela e ainda não pago nela). */
const ABERTO_NO_CORTE = (a) => `${a}.DATA_LANCAMENTO <= :corte AND (${SEM_DATA(`${a}.DATA_PGTO`)} OR ${a}.DATA_PGTO > :corte)`; // baixas-somente-leitura

/**
 * Geração de caixa: recebido − pago no período, pelo realizado do Fluxo de caixa.
 * Recebido = valor pago dos títulos na data do pagamento, menos o bruto dos cartões usados na baixa, mais os cartões
 * creditados no período (bruto, na data do crédito) nas contas da empresa. Pago = valor pago dos títulos a pagar.
 * Todos os títulos entram: o sistema não separa o que é operacional de empréstimos e investimentos.
 */
async function geracaoCaixa(ctx) {
	const fin = ctx.banco('financeiro');
	const a = await um(ctx, `
		SELECT (SELECT IFNULL(SUM(cr.VALOR_PAGO - (SELECT COALESCE(SUM(x.VALOR_BRUTO), 0) FROM ${fin}.cartao_mvtos x -- baixas-somente-leitura
		                 JOIN ${fin}.contas_cartoes cc ON cc.CARTAO = x.CODIGO JOIN ${fin}.ct_cartao c ON c.CARTAO = x.CARTAO AND c.CONTA = x.CONTA
		                WHERE cc.CT_RECEB = cr.CODIGO)), 0)
		          FROM ${fin}.ct_receb cr
		         WHERE cr.VALOR_PAGO > 0 AND cr.DATA_PGTO BETWEEN :inicio AND :fim AND cr.FILIAL = :filial -- baixas-somente-leitura
		           AND IFNULL(cr.AGRUP_DESTINO, 0) = 0 AND ${SEM_DATA('cr.INADIMPLENCIA')} AND ${SEM_DATA('cr.DATA_DESCONTO')}
		           AND ${SEM_DATA('cr.CARTORIO')} AND ${SEM_DATA('cr.CAUCAO')}) AS recebido,
		       (SELECT IFNULL(SUM(ROUND(cm.VALOR_BRUTO, 2)), 0)
		          FROM ${fin}.cartao_mvtos cm JOIN ${fin}.ct_mvto ct ON ct.CODIGO = cm.CONTA
		         WHERE cm.CODIGO <> 0 AND cm.BAIXADO <> 'N' AND cm.DATA_CREDITO BETWEEN :inicio AND :fim
		           AND ct.FILIAL = :filial AND ct.TIPO_CONTA NOT IN ('T', 'C')) AS cartoes,
		       (SELECT IFNULL(SUM(ROUND(cp.VALOR_PAGO, 2)), 0) -- baixas-somente-leitura
		          FROM ${fin}.ct_pagar cp
		         WHERE cp.CODIGO <> 0 AND cp.VALOR_PAGO > 0 AND cp.DATA_PGTO BETWEEN :inicio AND :fim AND cp.FILIAL = :filial -- baixas-somente-leitura
		           AND IFNULL(cp.AGRUP_DESTINO, 0) = 0 AND ${SEM_DATA('cp.INADIMPLENCIA')}) AS pago`);
	return n(a.recebido) + n(a.cartoes) - n(a.pago);
}

/** Carteira a receber em aberto no fim do período: total, o que estava vencido e o vencido há mais de 30 dias. */
function carteiraReceber(ctx) {
	return umaVez(ctx, 'financeiro|carteira_receber', () => um(ctx, `
		SELECT IFNULL(SUM(cr.VALOR), 0) AS carteira,
		       IFNULL(SUM(IF(cr.VENCIMENTO > '1900-01-01' AND cr.VENCIMENTO < :corte, cr.VALOR, 0)), 0) AS vencido_total,
		       IFNULL(SUM(IF(cr.VENCIMENTO > '1900-01-01' AND cr.VENCIMENTO < :limite, cr.VALOR, 0)), 0) AS vencido
		  FROM ${ctx.banco('financeiro')}.ct_receb cr
		 WHERE cr.FILIAL = :filial AND cr.CODIGO <> 0 AND IFNULL(cr.AGRUP_DESTINO, 0) = 0 AND ${ABERTO_NO_CORTE('cr')}`,
	{ corte: ctx.fim, limite: somarDias(ctx.fim, -30) }));
}

async function inadimplencia30(ctx) {
	const a = await carteiraReceber(ctx);
	return percentual(a.vencido, a.carteira);
}

/**
 * Inadimplência do perfil de assinatura: o vencido em aberto sobre tudo o que há a receber em aberto, no fim do
 * período. A chave continua "inadimplencia_carteira" (a conta antiga, vencido ÷ faturado no período, passava de
 * 7.000% numa carteira com atrasos antigos e pouco faturamento no mês).
 */
async function inadimplenciaCarteira(ctx) {
	const a = await carteiraReceber(ctx);
	return percentual(a.vencido_total, a.carteira);
}

/**
 * Prazo médio (dias entre o lançamento e o vencimento, ponderado pelo valor) dos títulos lançados no período.
 * A pagar: só os títulos gerados por nota de entrada (os prazos negociados com fornecedores; folha, impostos e
 * despesas lançadas à mão ficam de fora). A receber: todos os títulos lançados.
 */
function prazoMedio(ctx, tabela) {
	return umaVez(ctx, `financeiro|prazo|${tabela}`, async () => {
		const a = await um(ctx, `
			SELECT SUM(GREATEST(DATEDIFF(x.VENCIMENTO, x.DATA_LANCAMENTO), 0) * x.VALOR) AS dias_valor, SUM(x.VALOR) AS valor
			  FROM ${ctx.banco('financeiro')}.${tabela} x
			 WHERE x.DATA_LANCAMENTO BETWEEN :inicio AND :fim AND x.FILIAL = :filial AND x.CODIGO <> 0
			   AND x.VENCIMENTO > '1900-01-01' AND IFNULL(x.AGRUP_DESTINO, 0) = 0 AND x.PROVISAO <> 'S'${tabela === 'ct_pagar' ? ' AND x.CHAVE_MVTO > 0' : ''}`);
		return dividir(a.dias_valor, a.valor);
	});
}

const prazoMedioPagamento = (ctx) => prazoMedio(ctx, 'ct_pagar');

/**
 * Estoque da empresa no fim do período, pelo custo médio atual do cadastro do produto (o custo da época não é
 * refeito aqui): saldo atual dos setores da empresa menos as entradas e mais as saídas registradas depois do fim.
 */
async function estoqueACusto(ctx) {
	const pri = ctx.banco('principal');
	const pub = ctx.banco('publico');
	const a = await um(ctx, `
		SELECT (SELECT IFNULL(SUM(${unidadesEstoque.sql.saldoBase('ps', 'ups')} * p.CUSTO_MEDIO), 0)
		          FROM ${pri}.prod_setor ps
		          JOIN ${pri}.setores s ON s.CODIGO = ps.SETOR AND s.FILIAL = :filial
		          JOIN ${pub}.cad_prod p ON p.CODIGO = ps.PRODUTO
		          LEFT JOIN ${pub}.unid_prod ups ON ups.CODIGO = ps.ID_UNID_PROD
		         WHERE ps.LIG_COD_REFERENCIA = 0) AS atual,
		       (SELECT IFNULL(SUM(IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE * p.CUSTO_MEDIO), 0)
		          FROM ${pri}.mvto_produtos m
		          JOIN ${pri}.setores s ON s.CODIGO = m.SETOR AND s.FILIAL = :filial
		          JOIN ${pub}.cad_prod p ON p.CODIGO = m.PRODUTO
		         WHERE m.DATA_MVTO > :fim AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')) AS depois`);
	return n(a.atual) - n(a.depois);
}

/**
 * Ciclo financeiro = dias de estoque + prazo médio de recebimento − prazo médio de pagamento.
 * Dias de estoque = estoque no fim do período ÷ custo das vendas do período × dias do período.
 * Os prazos são os dos títulos lançados no período (ver prazoMedio). Sem venda, sem título a receber, sem título
 * de compra no período ou com o estoque da empresa zerado ou negativo não há base.
 */
async function cicloFinanceiro(ctx) {
	const [estoque, f, receber, pagar] = await Promise.all([estoqueACusto(ctx), faturamento(ctx), prazoMedio(ctx, 'ct_receb'), prazoMedio(ctx, 'ct_pagar')]);
	// Estoque zerado ou negativo (saldos negativos maiores que os positivos) não dá dias de estoque
	if (!(estoque > 0) || !(f.custo > 0) || receber === null || pagar === null) return null;
	return (estoque / f.custo) * diasDoPeriodo(ctx) + receber - pagar;
}

/**
 * Cobranças no prazo: dos títulos com vencimento no período que seguiam em aberto 3 dias depois de vencer (e com esse
 * prazo já encerrado hoje), quantos têm histórico de cobrança lançado entre o vencimento e o 3º dia.
 */
async function cobrancasNoPrazo(ctx) {
	const fin = ctx.banco('financeiro');
	const a = await um(ctx, `
		SELECT COUNT(*) AS vencidos,
		       SUM(EXISTS (SELECT 1 FROM ${fin}.hist_cob h
		                    WHERE h.CODIGO_CR = cr.CODIGO AND h.DATA_LANCAMENTO BETWEEN cr.VENCIMENTO AND DATE_ADD(cr.VENCIMENTO, INTERVAL 3 DAY))) AS cobrados
		  FROM ${fin}.ct_receb cr
		 WHERE cr.VENCIMENTO BETWEEN :inicio AND :fim AND cr.VENCIMENTO <= :limite AND cr.FILIAL = :filial AND cr.CODIGO <> 0
		   AND IFNULL(cr.AGRUP_DESTINO, 0) = 0 AND cr.PROVISAO <> 'S'
		   AND (${SEM_DATA('cr.DATA_PGTO')} OR cr.DATA_PGTO > DATE_ADD(cr.VENCIMENTO, INTERVAL 3 DAY))`, // baixas-somente-leitura
	{ limite: somarDias(hojeLocal(), -3) });
	return percentual(a.cobrados, a.vencidos);
}

module.exports = [
	{
		chave: 'margem_ebitda', nome: 'Margem EBITDA', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Diretoria',
		origem: 'DRE gerencial',
		formula: 'Resultado antes de juros, impostos e depreciação ÷ receita líquida',
		calculo: null, pendente: PENDENTE_DRE,
	},
	{
		chave: 'margem_liquida', nome: 'Margem líquida', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Diretoria',
		origem: 'DRE gerencial',
		formula: 'Lucro líquido ÷ receita líquida',
		calculo: null, pendente: PENDENTE_DRE,
	},
	{
		chave: 'geracao_caixa_operacional', nome: 'Geração de caixa operacional', unidade: 'moeda', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Diretoria',
		origem: 'Fluxo de caixa realizado: baixas dos títulos a receber e a pagar e cartões creditados',
		formula: 'Recebimentos − pagamentos do período (todos os títulos baixados, na data da baixa)',
		calculo: geracaoCaixa,
	},
	{
		chave: 'ciclo_financeiro', nome: 'Ciclo financeiro', unidade: 'dias', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Diretoria',
		origem: 'Estoque, contas a receber e contas a pagar',
		formula: 'Dias de estoque (estoque a custo ÷ custo das vendas do período × dias do período) + prazo médio dos títulos a receber lançados − prazo médio dos títulos de compra lançados',
		calculo: cicloFinanceiro,
	},
	{
		chave: 'inadimplencia_30_dias', nome: 'Inadimplência acima de 30 dias', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'FINANCEIRA', area: 'Financeiro',
		origem: 'Contas a receber vencidas',
		formula: 'Vencido há mais de 30 dias ÷ carteira a receber em aberto, no fim do período',
		calculo: inadimplencia30,
	},
	{
		chave: 'inadimplencia_carteira', nome: 'Inadimplência', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'FINANCEIRA', area: 'Financeiro',
		origem: 'Contas a receber em aberto no fim do período, vencidas e a vencer',
		formula: 'Valor vencido em aberto ÷ total a receber em aberto, no último dia do período',
		calculo: inadimplenciaCarteira,
	},
	{
		chave: 'prazo_medio_pagamento', nome: 'Prazo médio de pagamento', unidade: 'dias', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Suprimentos',
		origem: 'Contas a pagar geradas pelas notas de entrada',
		formula: 'Média, ponderada pelo valor, dos dias entre o lançamento e o vencimento dos títulos de compra lançados no período',
		calculo: prazoMedioPagamento,
	},
	{
		chave: 'custo_logistico_sobre_receita', nome: 'Custo logístico sobre a receita', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Logística',
		origem: 'Fretes, conhecimentos de transporte e despesas da expedição',
		formula: 'Despesas de armazenagem e entrega ÷ receita líquida',
		calculo: null,
		pendente: 'Falta indicar quais planos financeiros ou centros de custo são de armazenagem e entrega: o sistema não marca essas despesas, e o frete das notas de venda é o cobrado do cliente, não o custo',
	},
	{
		chave: 'cobrancas_no_prazo', nome: 'Cobranças feitas no prazo', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Financeiro',
		origem: 'Histórico de cobrança registrado nos títulos a receber',
		formula: 'Títulos vencidos no período com cobrança registrada em até 3 dias do vencimento ÷ títulos que seguiam em aberto 3 dias depois de vencer',
		calculo: cobrancasNoPrazo,
	},
];
