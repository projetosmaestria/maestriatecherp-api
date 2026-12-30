/*
 * Indicadores de receita recorrente (perfil Serviços por assinatura), a partir dos contratos de venda.
 *
 * Contrato de venda = principal.cad_orca com TIPO '4' (controllers/vendas/contrato_venda.js). Regras reaproveitadas:
 *   - o total do contrato é o valor de cada parcela, e a periodicidade (FORMA_PAGTO_CONTRATO) diz de quanto em quanto
 *     tempo ela vence: Q quinzenal (duas por mês), M mensal, B bimestral, T trimestral, S semestral, A anual
 *     (services/vendas/contrato_parcelas.js). Mensalidade = total × 2 (Q), ÷ 1, 2, 3, 6 ou 12;
 *   - contrato ativo: com vigência, não reprovado (RE) e não cancelado (CA), como services/vendas/contrato_vigencia.js.
 *     Aqui a conta é feita numa data: vale o contrato com a data dentro da vigência e, no cancelado, só até a véspera
 *     do cancelamento (DATA_CANCELAMENTO, gravada pelo cancelamento do contrato). Cancelado sem data não conta;
 *   - valor do contrato numa data passada: o total atual, voltando os reajustes feitos depois da data pelo histórico
 *     de reajustes (principal.contrato_reajuste, services/vendas/contrato_reajuste.js). Alteração de valor feita direto
 *     no cadastro do contrato não tem histórico por data: vale o valor atual.
 *
 * A carteira é comparada cliente a cliente entre duas datas (véspera do início e fim do período): cliente que não
 * tinha contrato e passou a ter é receita nova; quem tinha e tem mais é expansão; quem tinha e tem menos é redução;
 * quem tinha e não tem mais é cancelamento. Assim receita do fim = receita do início + nova + expansão − redução −
 * cancelamento.
 */
const { n, dividir, percentual, somarDias, somarMeses, um, umaVez } = require('./apoio');

const VAZIA = '1900-01-01'; // o desktop grava 1899-12-30 em data vazia
const MODULO = 'Contratos';

/** O histórico de reajustes (tabela do SAX Web) existe nesta base? */
function temHistoricoReajuste(ctx) {
	return umaVez(ctx, 'assinatura|historico_reajuste', async () => {
		const linha = await um(ctx, `SELECT COUNT(*) AS total FROM information_schema.TABLES WHERE TABLE_SCHEMA = :banco AND TABLE_NAME = 'contrato_reajuste'`,
			{ banco: String(ctx.banco('principal')).replace(/`/g, '') });
		return n(linha.total) > 0;
	});
}

/** Multiplicador que leva o total do contrato (valor da parcela) para o valor por mês. */
const POR_MES = `(CASE IFNULL(c.FORMA_PAGTO_CONTRATO, 'M') WHEN 'Q' THEN 2 WHEN 'B' THEN 1 / 2 WHEN 'T' THEN 1 / 3 WHEN 'S' THEN 1 / 6 WHEN 'A' THEN 1 / 12 ELSE 1 END)`;

/** Contrato da empresa ativo na data :dia (apelido c). */
const ATIVO_NA_DATA = (dia = ':dia') => `c.TIPO = '4' AND c.FILIAL = :filial
	AND c.INICIO_VIGENCIA > '${VAZIA}' AND c.INICIO_VIGENCIA <= ${dia} AND c.FIM_VIGENCIA >= ${dia}
	AND c.SITUACAO <> 'RE' AND NOT (c.SITUACAO = 'CA' AND IFNULL(c.DATA_CANCELAMENTO, '${VAZIA}') <= ${dia})`;

/** Carteira na data: Map cliente -> receita recorrente mensal. */
function carteira(ctx, dia) {
	return umaVez(ctx, `assinatura|carteira|${dia}`, async () => {
		const pri = ctx.banco('principal');
		const valor = (await temHistoricoReajuste(ctx))
			? `COALESCE((SELECT r.VALOR_ANTES FROM ${pri}.contrato_reajuste r WHERE r.CONTRATO_ID = c.CODIGO AND r.DATA > :dia ORDER BY r.DATA, r.ID LIMIT 1), c.TOTAL_GERAL)`
			: 'c.TOTAL_GERAL';
		const linhas = await ctx.consultar(`
			SELECT c.CLIENTE AS cliente, SUM(${valor} * ${POR_MES}) AS mensal
			  FROM ${pri}.cad_orca c
			 WHERE ${ATIVO_NA_DATA()}
			 GROUP BY c.CLIENTE`, { dia });
		return new Map(linhas.map((l) => [Number(l.cliente), n(l.mensal)]));
	});
}

const soma = (mapa) => [...mapa.values()].reduce((s, v) => s + v, 0);

/** Movimento da carteira entre a véspera do início e o fim do período. */
async function movimento(ctx) {
	const antes = await carteira(ctx, somarDias(ctx.inicio, -1));
	const depois = await carteira(ctx, ctx.fim);
	const m = { inicial: soma(antes), final: soma(depois), clientes: depois.size, nova: 0, expansao: 0, reducao: 0, cancelada: 0 };
	for (const [cliente, valor] of depois) {
		if (!antes.has(cliente)) m.nova += valor;
		else if (valor > antes.get(cliente)) m.expansao += valor - antes.get(cliente);
		else m.reducao += antes.get(cliente) - valor;
	}
	for (const [cliente, valor] of antes) if (!depois.has(cliente)) m.cancelada += valor;
	return m;
}

async function receitaRecorrente(ctx) {
	return (await movimento(ctx)).final;
}

/** Em 12 meses: quanto os clientes de um ano atrás representam hoje, sobre o que representavam. */
async function retencaoLiquida(ctx) {
	const antes = await carteira(ctx, somarMeses(ctx.fim, -12));
	const depois = await carteira(ctx, ctx.fim);
	let mantido = 0;
	for (const cliente of antes.keys()) mantido += depois.get(cliente) || 0;
	return percentual(mantido, soma(antes));
}

async function receitaMediaPorConta(ctx) {
	const m = await movimento(ctx);
	return dividir(m.final, m.clientes);
}

async function churn(ctx) {
	const m = await movimento(ctx);
	return percentual(m.cancelada + m.reducao, m.inicial);
}

/**
 * Reajustes aplicados: contratos com data-base no período (aniversário do último reajuste ou, sem reajuste, do início
 * da vigência — a regra do aviso de 12 meses do desktop, _Shared/Funcoes.pas AvisarVencimentoContrato12Meses) e ativos
 * nessa data; reajustado = com reajuste gravado no período.
 */
async function reajustesAplicados(ctx) {
	const pri = ctx.banco('principal');
	const historico = await temHistoricoReajuste(ctx);
	const ultimoAntes = historico
		? `(SELECT MAX(r.DATA) FROM ${pri}.contrato_reajuste r WHERE r.CONTRATO_ID = c.CODIGO AND r.DATA < :inicio)`
		: `IF(c.ULTIMO_REAJUSTE > '${VAZIA}' AND c.ULTIMO_REAJUSTE < :inicio, c.ULTIMO_REAJUSTE, NULL)`;
	const reajustado = historico
		? `EXISTS (SELECT 1 FROM ${pri}.contrato_reajuste r WHERE r.CONTRATO_ID = c.CODIGO AND r.DATA BETWEEN :inicio AND :fim)`
		: `c.ULTIMO_REAJUSTE BETWEEN :inicio AND :fim`;
	const a = await um(ctx, `
		SELECT COUNT(*) AS previstos, IFNULL(SUM(x.reajustado), 0) AS reajustados
		  FROM (SELECT c.CODIGO, c.FIM_VIGENCIA, c.SITUACAO, c.DATA_CANCELAMENTO, ${reajustado} AS reajustado,
		               GREATEST(c.INICIO_VIGENCIA, IFNULL(${ultimoAntes}, c.INICIO_VIGENCIA)) AS base
		          FROM ${pri}.cad_orca c
		         WHERE c.TIPO = '4' AND c.FILIAL = :filial AND c.SITUACAO <> 'RE'
		           AND c.INICIO_VIGENCIA > '${VAZIA}' AND c.INICIO_VIGENCIA < :inicio AND c.FIM_VIGENCIA >= :inicio) x
		 WHERE TIMESTAMPDIFF(YEAR, x.base, :fim) >= 1
		   AND DATE_ADD(x.base, INTERVAL TIMESTAMPDIFF(YEAR, x.base, :fim) YEAR) >= :inicio
		   AND x.FIM_VIGENCIA >= DATE_ADD(x.base, INTERVAL TIMESTAMPDIFF(YEAR, x.base, :fim) YEAR)
		   AND NOT (x.SITUACAO = 'CA' AND IFNULL(x.DATA_CANCELAMENTO, '${VAZIA}') <= DATE_ADD(x.base, INTERVAL TIMESTAMPDIFF(YEAR, x.base, :fim) YEAR))`);
	return percentual(a.reajustados, a.previstos);
}

/**
 * Implantações concluídas no período: contratos da empresa com projeto ligado (cad_orca.ID_PROJETO) cujo projeto teve
 * o fim real (publico.projeto.DATA_FIM_REAL, a mesma data de "concluído" de controllers/geral/projeto.js) no período.
 * Início da contagem: a data de fechamento do contrato; sem ela, o início da vigência.
 */
const IMPLANTACOES = (ctx) => `
	  FROM ${ctx.banco('principal')}.cad_orca c
	  JOIN ${ctx.banco('publico')}.projeto p ON p.ID_PROJETO = c.ID_PROJETO
	 WHERE c.TIPO = '4' AND c.FILIAL = :filial AND c.ID_PROJETO > 0 AND c.SITUACAO NOT IN ('RE', 'CA')
	   AND p.DATA_FIM_REAL BETWEEN :inicio AND :fim`;
const ASSINATURA = `IF(c.DATA_FECHAMENTO_CONTRATO > '${VAZIA}', c.DATA_FECHAMENTO_CONTRATO, IF(c.INICIO_VIGENCIA > '${VAZIA}', c.INICIO_VIGENCIA, NULL))`;

async function prazoImplantacao(ctx) {
	const a = await um(ctx, `SELECT AVG(GREATEST(DATEDIFF(p.DATA_FIM_REAL, ${ASSINATURA}), 0)) AS dias ${IMPLANTACOES(ctx)} AND ${ASSINATURA} IS NOT NULL`);
	return a.dias === null || a.dias === undefined ? null : n(a.dias);
}

/** Horas apontadas (não rejeitadas) nos projetos das implantações concluídas no período ÷ implantações. */
async function horasImplantacao(ctx) {
	const a = await um(ctx, `
		SELECT COUNT(*) AS implantacoes, IFNULL(SUM(x.minutos), 0) AS minutos
		  FROM (SELECT p.ID_PROJETO,
		               (SELECT IFNULL(SUM(ap.MINUTOS), 0) FROM ${ctx.banco('publico')}.projeto_apontamento ap
		                 WHERE ap.PROJETO_ID = p.ID_PROJETO AND ap.SITUACAO <> 'R') AS minutos
		        ${IMPLANTACOES(ctx)}
		         GROUP BY p.ID_PROJETO) x`);
	return dividir(n(a.minutos) / 60, a.implantacoes);
}

const SEM_DRE = 'Depende da margem EBITDA, que só sai de um modelo de DRE da empresa com a linha de resultado identificada (a ligação do indicador com o modelo entra em etapa própria)';
const SEM_DESPESA_COMERCIAL = 'Falta uma configuração que diga quais planos financeiros ou centros de custo são despesas de marketing e vendas';

module.exports = [
	{
		chave: 'receita_recorrente_mensal', nome: 'Receita recorrente mensal (MRR)', unidade: 'moeda', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Diretoria', modulo: MODULO,
		origem: 'Contratos de venda ativos no fim do período, com o valor e a periodicidade de cada um',
		formula: 'Soma do valor por mês dos contratos ativos no último dia do período (receita anual = MRR × 12)',
		calculo: receitaRecorrente,
	},
	{
		chave: 'retencao_liquida_receita', nome: 'Retenção líquida de receita (NRR)', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Diretoria', modulo: MODULO,
		origem: 'Contratos de venda: reajustes, ampliações, reduções e cancelamentos dos clientes que eram ativos 12 meses antes',
		formula: 'MRR, no fim do período, dos clientes que tinham contrato ativo 12 meses antes ÷ MRR desses clientes 12 meses antes',
		calculo: retencaoLiquida,
	},
	{
		chave: 'regra_dos_40', nome: 'Regra dos 40', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Diretoria', modulo: MODULO,
		origem: 'Receita recorrente dos contratos e DRE gerencial',
		formula: 'Crescimento anual da receita recorrente (%) + margem EBITDA (%), em pontos',
		calculo: null, pendente: SEM_DRE,
	},
	{
		chave: 'ltv_sobre_cac', nome: 'Valor do cliente sobre o custo de aquisição (LTV ÷ CAC)', unidade: 'numero', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Diretoria', modulo: MODULO,
		origem: 'Contratos, cancelamentos e despesas comerciais',
		formula: '(Receita média por conta × margem bruta ÷ cancelamento mensal) ÷ custo de aquisição de cliente',
		calculo: null, pendente: `Depende do custo de aquisição de cliente e da margem bruta do serviço. ${SEM_DESPESA_COMERCIAL} e quais são custos de entrega do serviço`,
	},
	{
		chave: 'mrr_novo', nome: 'MRR novo', unidade: 'moeda', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Vendas', modulo: MODULO,
		origem: 'Contratos de venda de clientes que não tinham contrato ativo na véspera do período',
		formula: 'Valor por mês, no fim do período, dos contratos de clientes sem contrato ativo no início',
		calculo: async (ctx) => (await movimento(ctx)).nova,
	},
	{
		chave: 'mrr_expansao', nome: 'MRR de expansão', unidade: 'moeda', sentido: 'MAIOR', perspectiva: 'CLIENTES', area: 'Sucesso do cliente', modulo: MODULO,
		origem: 'Reajustes, adendos e contratos a mais de clientes que já tinham contrato ativo',
		formula: 'Aumento do valor por mês, entre o início e o fim do período, dos clientes que já eram ativos',
		calculo: async (ctx) => (await movimento(ctx)).expansao,
	},
	{
		chave: 'churn_receita', nome: 'Cancelamento de receita (churn)', unidade: 'percentual', sentido: 'MENOR', perspectiva: 'CLIENTES', area: 'Sucesso do cliente', modulo: MODULO,
		origem: 'Contratos de venda cancelados, encerrados sem renovação ou reduzidos',
		formula: '(MRR dos clientes que ficaram sem contrato ativo + redução dos que continuaram) ÷ MRR do início do período',
		calculo: churn,
	},
	{
		chave: 'custo_aquisicao_cliente', nome: 'Custo de aquisição de cliente (CAC)', unidade: 'moeda', sentido: 'MENOR', perspectiva: 'FINANCEIRA', area: 'Vendas', modulo: MODULO,
		origem: 'Despesas de marketing e vendas e contratos de clientes novos',
		formula: 'Despesas comerciais do período ÷ clientes novos',
		calculo: null, pendente: SEM_DESPESA_COMERCIAL,
	},
	{
		chave: 'retorno_cac', nome: 'Retorno do CAC, em meses', unidade: 'numero', sentido: 'MENOR', perspectiva: 'FINANCEIRA', area: 'Vendas', modulo: MODULO,
		origem: 'Custo de aquisição, mensalidade média e margem bruta',
		formula: 'Custo de aquisição de cliente ÷ (receita média por conta × margem bruta)',
		calculo: null, pendente: `Depende do custo de aquisição de cliente e da margem bruta do serviço. ${SEM_DESPESA_COMERCIAL} e quais são custos de entrega do serviço`,
	},
	{
		chave: 'receita_media_por_conta', nome: 'Receita média por conta (ARPA)', unidade: 'moeda', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Sucesso do cliente', modulo: MODULO,
		origem: 'Contratos de venda ativos no fim do período',
		formula: 'MRR ÷ clientes com contrato ativo no fim do período',
		calculo: receitaMediaPorConta,
	},
	{
		chave: 'margem_bruta_servico', nome: 'Margem bruta do serviço', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Operações', modulo: MODULO,
		origem: 'Receita e custos de suporte, implantação e infraestrutura',
		formula: '(Receita − custo de entrega do serviço) ÷ receita',
		calculo: null, pendente: 'Falta uma configuração que diga quais planos financeiros ou centros de custo são custos de entrega do serviço (suporte, implantação e infraestrutura)',
	},
	{
		chave: 'prazo_implantacao', nome: 'Prazo de implantação', unidade: 'dias', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Implantação', modulo: 'Gerenciamento de projetos',
		origem: 'Contratos de venda com projeto ligado e a data de fim real do projeto',
		formula: 'Média de dias entre o fechamento do contrato (sem ele, o início da vigência) e o fim real do projeto, nos projetos concluídos no período',
		calculo: prazoImplantacao,
	},
	{
		chave: 'reajustes_contrato_aplicados', nome: 'Reajustes de contrato aplicados', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Financeiro', modulo: MODULO,
		origem: 'Contratos de venda na data-base (aniversário do último reajuste ou do início da vigência) e reajustes gravados',
		formula: 'Contratos reajustados no período ÷ contratos com data-base no período',
		calculo: reajustesAplicados,
	},
	{
		chave: 'horas_implantacao_por_cliente', nome: 'Horas de implantação por cliente', unidade: 'horas', sentido: 'MENOR', perspectiva: 'PROCESSOS', area: 'Implantação', modulo: 'Gerenciamento de projetos',
		origem: 'Horas apontadas nos projetos ligados aos contratos de venda',
		formula: 'Horas apontadas nos projetos concluídos no período ÷ projetos concluídos',
		calculo: horasImplantacao,
	},
	{
		chave: 'faturas_emitidas_na_data', nome: 'Faturas emitidas na data', unidade: 'percentual', sentido: 'MAIOR', perspectiva: 'FINANCEIRA', area: 'Financeiro', modulo: MODULO,
		origem: 'Faturamento recorrente dos contratos',
		formula: 'Faturas emitidas até o dia previsto ÷ faturas do período',
		calculo: null, pendente: 'O contrato guarda só o vencimento de cada parcela: falta o dia previsto para emitir a fatura e a data em que ela foi emitida',
	},
];
