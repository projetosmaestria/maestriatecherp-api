/*
 * Indicadores de estoque do BI > Planejamento estratégico.
 *
 * Estoque numa data: a regra de BI > Compras e Estoque > Evolução do estoque (controllers/compra/evolucao_estoque.js):
 * saldo atual dos setores (prod_setor.ESTOQUE × fator; fator 0 vale o da unidade do setor ou 1, como
 * services/estoque/unidades.js sql.saldoBase) menos as entradas e mais as saídas lançadas depois da data
 * (mvto_produtos E/S não cancelados; a quantidade já está na unidade base). Empresa: a do setor (setores.FILIAL).
 * Diferença para a Evolução do estoque: o valor usa sempre o custo médio atual do cadastro do produto (lá, o custo
 * gravado no último movimento de cada mês), para o estoque e as saídas ficarem na mesma base de custo. Como lá, os
 * saldos negativos entram na soma; quando o total do estoque não fica positivo, o indicador não tem base (null).
 *
 * Inventário: balanços encerrados (balancos SITUACAO 'E', pela data de encerramento) e os itens deles, com as regras
 * de controllers/compra/balanco.js: contado = contagem ou recontagem diferente de zero; quantidade que vale = a
 * recontagem quando há, senão a contagem; diferença = quantidade que vale + separado em pedidos − saldo da foto.
 *
 * Só leitura: nenhum saldo é alterado aqui (toda gravação de estoque é da rotina única, services/estoque/movimento.js).
 */
const { n, dividir, percentual, somarDias, somarMeses, diasDoPeriodo, um, umaVez, faturamento } = require('./apoio');

const SALDO_BASE = `(ps.ESTOQUE * IF(ps.FATOR_QTDE > 0, ps.FATOR_QTDE, IF(IFNULL(u.FATOR_QTDE, 0) > 0, u.FATOR_QTDE, 1)))`;
/** Saídas que são consumo do estoque: venda faturada, expedição, requisição de material e uso na produção. */
const CONSUMO = `m.ENT_SAI = 'S' AND m.TIPO IN ('F', 'E', 'Q', 'PU')`;
const MESES_MEDIA = 12;

/** Saldo atual dos setores da empresa por produto (unidade base). */
const saldoAtual = (ctx) => `
	SELECT ps.PRODUTO, SUM(${SALDO_BASE}) AS qtd
	  FROM ${ctx.banco('principal')}.prod_setor ps
	  JOIN ${ctx.banco('principal')}.setores s ON s.CODIGO = ps.SETOR AND s.FILIAL = :filial
	  LEFT JOIN ${ctx.banco('publico')}.unid_prod u ON u.CODIGO = ps.ID_UNID_PROD
	 WHERE ps.LIG_COD_REFERENCIA = 0
	 GROUP BY ps.PRODUTO`;

/** Movimentos de estoque dos setores da empresa (apelidos m e s). A data do movimento tem índice. */
const movimentos = (ctx) => `
	  FROM ${ctx.banco('principal')}.mvto_produtos m
	  JOIN ${ctx.banco('principal')}.setores s ON s.CODIGO = m.SETOR AND s.FILIAL = :filial`;

/** Valor do estoque de hoje, pelo custo médio atual. */
function valorAtual(ctx) {
	return umaVez(ctx, 'estoque|atual', async () => {
		const a = await um(ctx, `
			SELECT IFNULL(SUM(a.qtd * p.CUSTO_MEDIO), 0) AS valor
			  FROM (${saldoAtual(ctx)}) a
			  JOIN ${ctx.banco('publico')}.cad_prod p ON p.CODIGO = a.PRODUTO`);
		return n(a.valor);
	});
}

/** Valor do estoque no fim de cada data (lista de 'AAAA-MM-DD'), pelo custo médio atual. */
function valorNasDatas(ctx, datas) {
	return umaVez(ctx, `estoque|datas|${datas.join(',')}`, async () => {
		const menor = datas.slice().sort()[0];
		const somas = datas.map((d, i) => `IFNULL(SUM(IF(m.DATA_MVTO > :d${i}, IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE * p.CUSTO_MEDIO, 0)), 0) AS v${i}`);
		const [atual, depois] = await Promise.all([valorAtual(ctx), um(ctx, `
			SELECT ${somas.join(', ')}
			${movimentos(ctx)}
			  JOIN ${ctx.banco('publico')}.cad_prod p ON p.CODIGO = m.PRODUTO
			 WHERE m.DATA_MVTO > :menor AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')`,
		{ menor, ...Object.fromEntries(datas.map((d, i) => [`d${i}`, d])) })]);
		return datas.map((d, i) => atual - n(depois[`v${i}`]));
	});
}

/** Média do valor do estoque em 13 posições: o fim do período e o mesmo dia de cada um dos 12 meses anteriores. */
async function estoqueMedio(ctx) {
	const datas = Array.from({ length: MESES_MEDIA + 1 }, (_, i) => somarMeses(ctx.fim, -i));
	const valores = await valorNasDatas(ctx, datas);
	return valores.reduce((s, v) => s + v, 0) / valores.length;
}

/** Os 12 meses terminados no fim do período. */
const dozeMeses = (ctx) => ({ inicio: somarDias(somarMeses(ctx.fim, -MESES_MEDIA), 1), fim: ctx.fim });

/** Cobertura: valor do estoque no fim do período ÷ consumo médio diário do período, os dois pelo custo médio atual. */
async function cobertura(ctx) {
	const [[estoque], c] = await Promise.all([valorNasDatas(ctx, [ctx.fim]), um(ctx, `
		SELECT IFNULL(SUM(m.QUANTIDADE * p.CUSTO_MEDIO), 0) AS consumo
		${movimentos(ctx)}
		  JOIN ${ctx.banco('publico')}.cad_prod p ON p.CODIGO = m.PRODUTO
		 WHERE m.DATA_MVTO BETWEEN :inicio AND :fim AND m.CANCELADA = 'N' AND ${CONSUMO}`)]);
	// Sem consumo no período, ou com o estoque zerado ou negativo no total (saldos negativos), não há base
	if (n(c.consumo) <= 0 || estoque <= 0) return null;
	return dividir(estoque, n(c.consumo) / diasDoPeriodo(ctx));
}

/** Itens contados nos balanços encerrados no período, e quantos deles tinham diferença. */
function inventario(ctx) {
	return umaVez(ctx, 'estoque|inventario', () => um(ctx, `
		SELECT IFNULL(SUM(i.DIGIT <> 0 OR i.REDIGIT <> 0), 0) AS contados,
		       IFNULL(SUM((i.DIGIT <> 0 OR i.REDIGIT <> 0)
		           AND ABS(IF(i.REDIGIT <> 0, i.REDIGIT, i.DIGIT) + IFNULL(i.QUANTIDADE_SEPARADA_PEDIDO, 0) - i.ESTOQUE) > 0.0000001), 0) AS diferentes
		  FROM ${ctx.banco('principal')}.balancos b
		  JOIN ${ctx.banco('principal')}.itens_balanco i ON i.BALANCO = b.CODIGO
		  JOIN ${ctx.banco('principal')}.setores s ON s.CODIGO = i.SETOR AND s.FILIAL = :filial
		 WHERE b.SITUACAO = 'E' AND b.DATA_ENCER BETWEEN :inicio AND :fim`));
}

async function acuracidade(ctx) {
	const i = await inventario(ctx);
	return percentual(n(i.contados) - n(i.diferentes), i.contados);
}

async function itensComDiferenca(ctx) {
	const i = await inventario(ctx);
	return n(i.contados) ? n(i.diferentes) : null;
}

async function retornoSobreEstoque(ctx) {
	const [f, medio] = await Promise.all([faturamento(ctx, dozeMeses(ctx)), estoqueMedio(ctx)]);
	return medio > 0 ? (f.receita_liquida - f.custo) / medio : null;
}

async function giro(ctx) {
	const [f, medio] = await Promise.all([faturamento(ctx, dozeMeses(ctx)), estoqueMedio(ctx)]);
	return medio > 0 ? f.custo / medio : null;
}

/**
 * Estoque parado: valor (custo médio atual) do saldo, no fim do período, dos produtos sem nenhuma saída de consumo
 * nos 90 dias até o fim do período ÷ valor de todo o estoque. Só os produtos com saldo positivo contam.
 */
async function parado(ctx) {
	const a = await um(ctx, `
		SELECT IFNULL(SUM(x.valor), 0) AS total, IFNULL(SUM(IF(x.saiu = 0, x.valor, 0)), 0) AS parado
		  FROM (SELECT (a.qtd - IFNULL(d.liquido, 0)) * p.CUSTO_MEDIO AS valor, (sa.PRODUTO IS NOT NULL) AS saiu
		          FROM (${saldoAtual(ctx)}) a
		          JOIN ${ctx.banco('publico')}.cad_prod p ON p.CODIGO = a.PRODUTO
		          LEFT JOIN (SELECT m.PRODUTO, SUM(IF(m.ENT_SAI = 'E', 1, -1) * m.QUANTIDADE) AS liquido
		                     ${movimentos(ctx)}
		                      WHERE m.DATA_MVTO > :fim AND m.CANCELADA = 'N' AND m.ENT_SAI IN ('E', 'S')
		                      GROUP BY m.PRODUTO) d ON d.PRODUTO = a.PRODUTO
		          LEFT JOIN (SELECT DISTINCT m.PRODUTO
		                     ${movimentos(ctx)}
		                      WHERE m.DATA_MVTO BETWEEN :desde AND :fim AND m.CANCELADA = 'N' AND ${CONSUMO}) sa ON sa.PRODUTO = a.PRODUTO
		         WHERE a.qtd - IFNULL(d.liquido, 0) > 0) x`,
	{ desde: somarDias(ctx.fim, -89) });
	return percentual(a.parado, a.total);
}

module.exports = [
	{
		chave: 'cobertura_estoque', nome: 'Cobertura de estoque', unidade: 'dias', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Suprimentos',
		origem: 'Saldo dos setores de estoque e saídas por venda, expedição, requisição e uso na produção',
		formula: 'Valor do estoque no fim do período ÷ consumo médio diário do período, pelo custo médio atual',
		calculo: cobertura,
	},
	{
		chave: 'acuracidade_estoque', nome: 'Acuracidade do estoque', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'PROCESSOS', area: 'Estoque',
		origem: 'Balanços de estoque encerrados no período',
		formula: 'Itens contados sem diferença ÷ itens contados',
		calculo: acuracidade,
	},
	{
		chave: 'itens_diferenca_inventario', nome: 'Itens com diferença no inventário', unidade: 'numero', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Estoque',
		origem: 'Balanços de estoque encerrados no período',
		formula: 'Itens contados com diferença entre a contagem e o saldo',
		calculo: itensComDiferenca,
	},
	{
		chave: 'retorno_sobre_estoque', nome: 'Retorno sobre o estoque', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Diretoria',
		origem: 'Notas fiscais de venda, devoluções e saldo de estoque a custo',
		formula: 'Lucro bruto dos últimos 12 meses (receita líquida − custo das vendas) ÷ estoque médio dos 12 meses, em vezes',
		calculo: retornoSobreEstoque,
	},
	{
		chave: 'giro_estoque', nome: 'Giro de estoque', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'PROCESSOS', area: 'Suprimentos',
		origem: 'Custo das vendas faturadas e saldo de estoque a custo',
		formula: 'Custo das vendas dos últimos 12 meses ÷ estoque médio dos 12 meses, em vezes',
		calculo: giro,
	},
	{
		chave: 'estoque_parado_90_dias', nome: 'Estoque parado há mais de 90 dias', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Compras',
		origem: 'Saldo dos setores de estoque e movimentação dos produtos',
		formula: 'Valor do estoque dos produtos sem saída nos últimos 90 dias ÷ valor de todo o estoque',
		calculo: parado,
	},
];
