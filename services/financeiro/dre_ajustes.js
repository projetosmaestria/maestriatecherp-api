/*
 * Variáveis do DRE calculadas pelos títulos pagos e recebidos (Financeiro > Variáveis de DRE, origem "Calculada pelo
 * sistema"): juros, multas e descontos da baixa das contas a receber (ct_receb) e a pagar (ct_pagar).
 *
 *   - só títulos baixados (com valor e data de pagamento): antes da baixa não há juros, multa nem desconto efetivos;
 *   - o mês segue o regime do DRE (competência ou vencimento do título). No regime de caixa ficam zeradas: as contas
 *     do modelo já entram pelo valor pago, com esses valores dentro (somar de novo contaria duas vezes);
 *   - multa recebida: a gravada no título, até o que de fato entrou acima do valor (relatórios do desktop gravam a
 *     multa calculada em títulos recebidos sem ela);
 *   - multa paga: a gravada no título ou, sem ela, o que foi pago acima de valor + juros - desconto. A baixa de
 *     pagamentos (BAIXAR_PAGAR.pas e a da web) põe a multa só no valor pago, sem gravar VALOR_MULTA;
 *   - valem os filtros de empresas, projetos e centros de custo do DRE; título com rateio entra na proporção das
 *     linhas do rateio que atendem ao filtro. Os valores são positivos: quem subtrai é a operação ou o sinal do bloco.
 */

const JUROS = 'IFNULL(P.JUROS, 0)';
const MULTA = 'IFNULL(P.VALOR_MULTA, 0)';
const DESCONTO = 'IFNULL(P.DESCONTO, 0)';

/** Cálculo da variável → tabela dos títulos, expressão por título (alias P), nome e explicação. */
const AJUSTES = {
	juros_recebidos: {
		tabela: 'ct_receb', sql: JUROS, nome: 'Juros recebidos',
		descricao: 'Juros recebidos: juros da baixa das contas a receber.',
	},
	multas_recebidas: {
		tabela: 'ct_receb', nome: 'Multas recebidas',
		sql: `LEAST(${MULTA}, GREATEST(P.VALOR_PAGO - (P.VALOR + ${JUROS} - ${DESCONTO} + IFNULL(P.ACRESCIMO, 0)), 0))`,
		descricao: 'Multas recebidas: multa da baixa das contas a receber, até o valor que de fato entrou a mais no recebimento.',
	},
	desconto_concedido: {
		tabela: 'ct_receb', sql: DESCONTO, nome: 'Descontos concedidos',
		descricao: 'Descontos concedidos: descontos dados aos clientes na baixa das contas a receber.',
	},
	juros_pagos: {
		tabela: 'ct_pagar', sql: JUROS, nome: 'Juros pagos',
		descricao: 'Juros pagos: juros da baixa das contas a pagar.',
	},
	multas_pagas: {
		tabela: 'ct_pagar', nome: 'Multas pagas',
		sql: `IF(${MULTA} > 0, ${MULTA}, IF(P.VALOR > 0, GREATEST(P.VALOR_PAGO - (P.VALOR + ${JUROS} - ${DESCONTO}), 0), 0))`,
		descricao: 'Multas pagas: multa da baixa das contas a pagar; sem a multa informada no título, o que foi pago acima do valor mais os juros, menos o desconto.',
	},
	desconto_recebido: {
		tabela: 'ct_pagar', sql: DESCONTO, nome: 'Descontos recebidos',
		descricao: 'Descontos recebidos: descontos obtidos dos fornecedores na baixa das contas a pagar.',
	},
};
const REGRA = ' Só títulos já baixados, no mês da competência ou do vencimento, conforme o regime do DRE. No regime de caixa fica zerada, porque as contas já entram pelo valor pago.';
const COLUNA_RATEIO = { ct_receb: 'RECEBER_ID', ct_pagar: 'PAGAR_ID' };
const TABELAS = Object.keys(COLUNA_RATEIO);

const ehAjuste = (calculo) => Object.prototype.hasOwnProperty.call(AJUSTES, calculo);
const daTabela = (tabela) => Object.keys(AJUSTES).filter((c) => AJUSTES[c].tabela === tabela);

/**
 * SQL das somas por período (AAAA-MM) de uma tabela de títulos, uma coluna por cálculo.
 * periodo: expressão do mês; condicoes(rateio): condições do DRE; porRateio: há filtro de projeto ou centro de custo
 * (o vínculo do título com rateio é o de cada linha dele). Sem esse filtro o título entra inteiro, com ou sem rateio.
 */
function sqlSoma(tabela, { periodo, condicoes, porRateio }) {
	const coluna = COLUNA_RATEIO[tabela];
	const somas = (peso) => daTabela(tabela).map((c) => `SUM(${peso}${AJUSTES[c].sql}) AS ${c}`).join(', ');
	if (!porRateio) return `SELECT ${periodo} AS PERIODO, ${somas('')} FROM ${tabela} P WHERE ${condicoes(false)} GROUP BY PERIODO`;
	return `
        SELECT ${periodo} AS PERIODO, ${somas('')}
          FROM ${tabela} P
          LEFT JOIN (SELECT DISTINCT ${coluna} AS ID FROM ct_rateio WHERE ${coluna} > 0) com_rateio ON com_rateio.ID = P.CODIGO
         WHERE com_rateio.ID IS NULL
           AND ${condicoes(false)}
         GROUP BY PERIODO
        UNION ALL
        SELECT ${periodo} AS PERIODO, ${somas('IF(P.VALOR > 0, IF(ra.VALOR > 0, ra.VALOR, P.VALOR) / P.VALOR, 0) * ')}
          FROM ct_rateio ra
          STRAIGHT_JOIN ${tabela} P ON P.CODIGO = ra.${coluna}
         WHERE ra.${coluna} > 0
           AND ${condicoes(true)}
         GROUP BY PERIODO`;
}

/** Junta as linhas das consultas: { periodo: { calculo: valor } }, com duas casas. */
function juntar(linhas) {
	const periodos = {};
	linhas.filter((l) => l.PERIODO).forEach((l) => {
		const p = periodos[l.PERIODO] = periodos[l.PERIODO] || {};
		Object.keys(AJUSTES).filter((c) => l[c] !== undefined).forEach((c) => { p[c] = (p[c] || 0) + (parseFloat(l[c]) || 0); });
	});
	Object.values(periodos).forEach((p) => Object.keys(p).forEach((c) => { p[c] = Math.round(p[c] * 100) / 100; }));
	return periodos;
}

/** Por que as variáveis ficam zeradas com estes filtros (null = são calculadas). */
function motivoZerada({ regime, situacao }) {
	if (regime === 'pagamento') return 'no regime de caixa as contas já entram pelo valor pago, com juros, multas e descontos dentro';
	if (situacao === 'abertos') return 'títulos em aberto ainda não têm juros, multas nem descontos da baixa';
	return null;
}

const DESCRICOES = Object.fromEntries(Object.entries(AJUSTES).map(([c, a]) => [c, a.descricao + REGRA]));
const NOMES = Object.fromEntries(Object.entries(AJUSTES).map(([c, a]) => [c, a.nome]));

module.exports = { AJUSTES, DESCRICOES, NOMES, TABELAS, ehAjuste, daTabela, sqlSoma, juntar, motivoZerada };
