/*
 * Apoio dos indicadores do BI > Planejamento estratégico: contas comuns e a base das vendas faturadas.
 * Não é um arquivo de indicadores (o catálogo ignora este arquivo).
 *
 * Venda faturada: a mesma regra dos painéis de vendas do BI (controllers/vendas/painel_vendas.js e
 * controllers/vendas/devolucoes_bi.js): notas não canceladas das transações com "Gerar BI", pela data de emissão,
 * com as devoluções de venda (transação de devolução com entrada) descontadas na data da devolução.
 */
const dev = require('../../../../controllers/vendas/devolucoes_bi');

const n = (v) => Number(v) || 0;
/** a ÷ b, ou null quando não há base (divisor zero ou vazio). */
const dividir = (a, b) => (n(b) ? n(a) / n(b) : null);
/** (a ÷ b) × 100, ou null quando não há base. */
const percentual = (a, b) => (n(b) ? (n(a) / n(b)) * 100 : null);

const p2 = (x) => String(x).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const data = (texto) => new Date(`${texto}T12:00:00`);
/** Data 'AAAA-MM-DD' somada de dias (negativo volta). */
const somarDias = (texto, dias) => { const d = data(texto); d.setDate(d.getDate() + dias); return iso(d); };
/** Data 'AAAA-MM-DD' somada de meses, no mesmo dia (o dia 31 vira o último dia do mês de destino). */
function somarMeses(texto, meses) {
	const [a, m, d] = texto.split('-').map(Number);
	const ultimo = new Date(a, m - 1 + meses + 1, 0).getDate();
	return iso(new Date(a, m - 1 + meses, Math.min(d, ultimo)));
}
/** Dias do período, contando o primeiro e o último. */
const diasDoPeriodo = (ctx) => Math.round((data(ctx.fim) - data(ctx.inicio)) / 86400000) + 1;
/** Dias úteis (segunda a sexta) entre duas datas, contando as duas. Feriados não são descontados. */
function diasUteis(inicio, fim) {
	let total = 0;
	for (let d = data(inicio); d <= data(fim); d.setDate(d.getDate() + 1)) if (d.getDay() !== 0 && d.getDay() !== 6) total++;
	return total;
}

/** Primeira linha da consulta (ou {}). Os parâmetros :filial, :inicio e :fim já vão pelo ctx.consultar. */
async function um(ctx, sql, extras = {}) {
	const [linha] = await ctx.consultar(sql, extras);
	return linha || {};
}

/**
 * FROM/WHERE das notas de venda faturadas da empresa num período (:ini e :fim). Apelidos: nf (nota) e t (transação).
 * Com `itens`, uma linha por item de produto (mp), do lado certo da nota (saída na venda, entrada na devolução).
 * A data de emissão tem índice em cad_nf.
 */
const notas = (ctx, { itens = false } = {}) => `
	  FROM ${ctx.banco('principal')}.cad_nf nf
	  JOIN ${ctx.banco('principal')}.transacoes t ON t.CODIGO = nf.TRANSACAO AND t.FILIAL = nf.FILIAL AND ${dev.TRANSACAO()}${itens ? `
	  JOIN ${ctx.banco('principal')}.mvto_produtos mp ON mp.CHAVE_MVTO = nf.CODIGO AND mp.TIPO = 'F' AND ${dev.ITEM_DO_LADO()} AND IFNULL(mp.CANCELADA, 'N') <> 'S'` : ''}
	 WHERE nf.FILIAL = :filial AND nf.DATA_EMISSAO BETWEEN :ini AND :fim AND IFNULL(nf.CANCELADA, 'N') <> 'S'`;

const guardado = new WeakMap();
/** Guarda o resultado por ctx e chave: vários indicadores do mesmo cálculo fazem a consulta uma vez só. */
function umaVez(ctx, chave, funcao) {
	if (!guardado.has(ctx)) guardado.set(ctx, new Map());
	const mapa = guardado.get(ctx);
	if (!mapa.has(chave)) mapa.set(chave, funcao());
	return mapa.get(chave);
}

/**
 * Faturamento da empresa num período (padrão: o do ctx), líquido das devoluções:
 *   notas e clientes (só as notas de venda), faturado (total das notas), receita (produtos e serviços menos os
 *   descontos, sem frete e sem os impostos somados à nota), impostos (ICMS e ISS destacados nas notas),
 *   receita_liquida (receita − impostos) e custo (quantidade × custo médio dos produtos e dos serviços das notas,
 *   como o lucro do painel de vendas e o CMV do DRE).
 * PIS e Cofins não entram nos impostos: a nota guarda só as alíquotas dos itens, não o valor.
 */
function faturamento(ctx, { inicio = ctx.inicio, fim = ctx.fim } = {}) {
	return umaVez(ctx, `faturamento|${inicio}|${fim}`, async () => {
		const r = { ini: inicio, fim };
		const pri = ctx.banco('principal');
		const a = await um(ctx, `
			SELECT COUNT(DISTINCT ${dev.soVenda('nf.CODIGO')}) AS notas, COUNT(DISTINCT ${dev.soVenda('nf.CODIGO_CLI_FOR')}) AS clientes,
			       IFNULL(SUM(${dev.assinado('nf.TOTAL_NF')}), 0) AS faturado,
			       IFNULL(SUM(${dev.assinado('(nf.TOTAL_PRODUTOS - nf.DESC_PROD + nf.TOTAL_SERVICOS - nf.DESC_SERV)')}), 0) AS receita,
			       IFNULL(SUM(${dev.assinado('(IFNULL(nf.VALOR_ICMS, 0) + IFNULL(nf.ISSQN, 0))')}), 0) AS impostos
			${notas(ctx)}`, r);
		const c = await um(ctx, `
			SELECT (SELECT IFNULL(SUM(x.SINAL * mp.QUANTIDADE * mp.CUSTO_MEDIO), 0)
			          FROM (SELECT DISTINCT nf.CODIGO, ${dev.SINAL()} AS SINAL ${notas(ctx)}) x
			          JOIN ${pri}.mvto_produtos mp ON mp.CHAVE_MVTO = x.CODIGO AND mp.TIPO = 'F')
			     + (SELECT IFNULL(SUM(x.SINAL * ms.QUANTIDADE * ms.CUSTO_MEDIO), 0)
			          FROM (SELECT DISTINCT nf.CODIGO, ${dev.SINAL()} AS SINAL ${notas(ctx)}) x
			          JOIN ${pri}.mvto_servicos ms ON ms.CHAVE_MVTO = x.CODIGO AND IFNULL(ms.CANCELADA, 'N') <> 'S') AS custo`, r);
		return {
			notas: n(a.notas), clientes: n(a.clientes), faturado: n(a.faturado), receita: n(a.receita), impostos: n(a.impostos),
			receita_liquida: n(a.receita) - n(a.impostos), custo: n(c.custo),
		};
	});
}

module.exports = { dev, n, dividir, percentual, somarDias, somarMeses, diasDoPeriodo, diasUteis, um, umaVez, notas, faturamento };
