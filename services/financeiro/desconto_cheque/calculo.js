/*
 * Cálculos do desconto de cheques, sem banco (CadDescCheques.pas e o relatório "Visualizar..." de DescCheques.pas):
 *   dias de juros do cheque = vencimento − data do desconto + dias de compensação: 2 se o cheque vale menos de R$ 300,00
 *     e 1 nos demais (regra fixa do desktop, SpeedButton11Click e ImprimeCheques);
 *   % do cheque = % mensal ÷ 30 × dias; juros = valor × % ÷ 100, nunca acima do valor do cheque (Grid1CellValidate);
 *   % mensal equivalente = juros ÷ Σ(valor × dias) × 100 × 30 (CalcJurosMensal);
 *   prazo médio = Σ(valor × dias) ÷ Σ valor (ponderado pelo valor, como o relatório);
 *   taxa mensal do relatório = (juros ÷ cheques) ÷ prazo médio × 30 × 100;
 *   líquido = cheques − (juros + IOF + tarifas); valor em dinheiro (VALOR_DINHEIRO) = líquido − cheques de entrada (TotalizarDin).
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const r4 = (v) => Math.round((Number(v) || 0) * 10000) / 10000;
const LIMITE_COMPENSACAO = 300;

/** Dias corridos entre a data do desconto e o vencimento (inteiro, como o Trunc do desktop). */
function diasCorridos(vencimento, dataDesconto) {
	const v = Date.parse(`${String(vencimento).slice(0, 10)}T00:00:00Z`);
	const d = Date.parse(`${String(dataDesconto).slice(0, 10)}T00:00:00Z`);
	if (Number.isNaN(v) || Number.isNaN(d)) return 0;
	return Math.trunc((v - d) / 86400000);
}

/** Dias de compensação do cheque: 2 abaixo de R$ 300,00, 1 nos demais. */
const diasCompensacao = (valor) => (r2(valor) < LIMITE_COMPENSACAO ? 2 : 1);

/** Dias de juros do cheque (corridos + compensação). */
const dias = (cheque, dataDesconto) => diasCorridos(cheque.vencimento, dataDesconto) + diasCompensacao(cheque.valor);

/** Juros digitados no cheque: nunca negativos nem acima do valor dele. */
const limitarJuros = (valor, juros) => Math.min(r2(Math.max(Number(juros) || 0, 0)), r2(valor));
const percentualDe = (valor, juros) => (Number(valor) > 0 ? r4((Number(juros) / Number(valor)) * 100) : 0);

/** Juros e % de um cheque pelo % de juros mensal. */
function jurosPeloMensal(cheque, percMensal, dataDesconto) {
	const percentual = r4((Number(percMensal) || 0) / 30 * dias(cheque, dataDesconto));
	return { percentual, juros: limitarJuros(cheque.valor, r2((Number(cheque.valor) || 0) * percentual / 100)) };
}

const baseJuros = (cheques, dataDesconto) => cheques.reduce((s, c) => s + (Number(c.valor) || 0) * dias(c, dataDesconto), 0);

/** % mensal equivalente aos juros totais distribuídos pelo valor × dias dos cheques. */
function percMensalEquivalente(cheques, jurosTotal, dataDesconto) {
	const base = baseJuros(cheques, dataDesconto);
	return base > 0 ? r4((Number(jurosTotal) / base) * 100 * 30) : 0;
}

/** Prazo médio ponderado pelo valor (dias). */
function prazoMedio(cheques, dataDesconto) {
	const total = cheques.reduce((s, c) => s + (Number(c.valor) || 0), 0);
	return total > 0 ? r2(baseJuros(cheques, dataDesconto) / total) : 0;
}

/**
 * Totais do desconto: cheques (cada um com valor, vencimento e valor_juros), IOF, tarifas e o valor dos cheques de
 * entrada. Devolve também o prazo médio e a taxa mensal do relatório.
 */
function totais(cheques, { iof = 0, tarifas = 0, entrada = 0 } = {}, dataDesconto = null) {
	const valorCheques = r2(cheques.reduce((s, c) => s + (Number(c.valor) || 0), 0));
	const juros = r2(cheques.reduce((s, c) => s + (Number(c.valor_juros ?? c.juros) || 0), 0));
	const encargos = r2(juros + r2(iof) + r2(tarifas));
	const liquido = r2(valorCheques - encargos);
	const prazo = dataDesconto && cheques.length ? prazoMedio(cheques, dataDesconto) : 0;
	return {
		quantidade: cheques.length, cheques: valorCheques, juros, iof: r2(iof), tarifas: r2(tarifas), encargos, liquido,
		entrada: r2(entrada), dinheiro: r2(liquido - r2(entrada)), total_entrada: liquido,
		percentual_juros: percentualDe(valorCheques, juros), prazo_medio: prazo,
		taxa_mensal: valorCheques > 0 && prazo > 0 ? r4((juros / valorCheques) / prazo * 30 * 100) : 0,
	};
}

module.exports = { r2, r4, LIMITE_COMPENSACAO, diasCorridos, diasCompensacao, dias, limitarJuros, percentualDe, jurosPeloMensal, percMensalEquivalente, prazoMedio, totais };
