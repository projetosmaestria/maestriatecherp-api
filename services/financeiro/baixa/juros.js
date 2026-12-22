const b = require('./banco');

/*
 * Juros e multa sugeridos na baixa de um título a receber, como o SAX desktop (UCalculadorJuros.pas e
 * UCalculadorMulta.pas, chamados pelo CalcularJuros do BAIXAR_RECEBER.pas). Regras do tipo de recebimento (tip_rece):
 *   JUROS  % ao dia; TIPO_JUROS S = simples (valor × taxa × dias) | C = capitalizado (juros sobre juros, dia a dia)
 *   MULTA  % do valor, cobrada uma vez quando passa da carência
 *   DIAS_MULTA  carência em dias (descontada dos dias de atraso no juros e na multa)
 *   CONSIDERAR_APENAS_DIAS_UTEIS  S = conta só os dias úteis: segunda a sexta, como o desktop (Dias_Uteis em Funcoes.pas
 *     tira só sábado e domingo; o cadastro de feriados não entra no cálculo dos juros)
 * Só leitura: não grava nada.
 */

const DIA = 24 * 60 * 60 * 1000;
const utc = (iso) => Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);

/** Dias entre o vencimento e o pagamento (0 quando pago em dia). */
function diasDeAtraso(vencimento, pagamento, { uteis = false } = {}) {
	const v = b.dataValida(vencimento);
	const p = b.dataValida(pagamento);
	if (!v || !p || p <= v) return 0;
	if (!uteis) return Math.round((utc(p) - utc(v)) / DIA);
	let dias = 0;
	for (let d = utc(v) + DIA; d <= utc(p); d += DIA) {
		const semana = new Date(d).getUTCDay();
		if (semana !== 0 && semana !== 6) dias++;
	}
	return dias;
}

/** Juros e multa de um título num dia de pagamento, pelas regras do tipo de recebimento (regra já lida). */
function calcular({ valor, vencimento }, regra, dataPagamento) {
	const r = regra || {};
	const atraso = diasDeAtraso(vencimento, dataPagamento, { uteis: String(r.uteis || '').toUpperCase() === 'S' });
	const dias = atraso - (Number(r.carencia) || 0);
	const base = Number(valor) || 0;
	const taxa = Number(r.juros) || 0;
	let juros = 0;
	if (dias > 0 && taxa > 0) {
		if (String(r.tipo_juros || '').toUpperCase() === 'C') {
			let montante = base;
			for (let i = 0; i < dias; i++) montante += montante * (taxa / 100);
			juros = montante - base;
		} else {
			juros = base * (taxa / 100) * dias;
		}
	}
	const multa = dias > 0 && Number(r.multa) > 0 ? base * (Number(r.multa) / 100) : 0;
	return { dias_atraso: atraso, dias_juros: Math.max(dias, 0), juros: b.r2(juros), multa: b.r2(multa) };
}

/** Regras de juros/multa dos tipos de recebimento: Map(codigo → regra). */
async function regras(t, tipos) {
	const lista = [...new Set((tipos || []).map(Number).filter((n) => n > 0))];
	if (!lista.length) return new Map();
	const linhas = await b.consultar(`SELECT CODIGO AS codigo, TRIM(NOME) AS nome, IFNULL(JUROS, 0) AS juros, IFNULL(MULTA, 0) AS multa,
		IFNULL(DIAS_MULTA, 0) AS carencia, IFNULL(TIPO_JUROS, 'S') AS tipo_juros, IFNULL(CONSIDERAR_APENAS_DIAS_UTEIS, 'N') AS uteis,
		IFNULL(MOVIMENTO_CONTA, 'S') AS movimento_conta, IFNULL(USA_PAG_REC_ANTECIPADO, 'N') AS antecipado,
		IFNULL(PLANO_FINANCEIRO_JUROS_ID, 0) AS plano_juros, IFNULL(CENTRO_CUSTO_JUROS_ID, 0) AS centro_juros,
		IFNULL(PLANO_FINANCEIRO_MULTA_ID, 0) AS plano_multa, IFNULL(CENTRO_CUSTO_MULTA_ID, 0) AS centro_multa,
		IFNULL(PLANO_FINANCEIRO_DESCONTO_ID, 0) AS plano_desconto, IFNULL(CENTRO_CUSTO_DESCONTO_ID, 0) AS centro_desconto
		FROM ${b.FIN()}.tip_rece WHERE CODIGO IN (:lista)`, { lista }, t);
	return new Map(linhas.map((l) => [Number(l.codigo), l]));
}

/**
 * Juros e multa sugeridos para a baixa: os gravados no título quando há (o desktop mostra o que veio da consulta),
 * senão os calculados pelo tipo de recebimento para a data do pagamento.
 */
function sugestao(tit, regra, dataPagamento) {
	// Título corrigido pelo índice financeiro: juros e multa sobre o valor original, como o desktop
	const c = calcular(tit.correcao ? { ...tit, valor: tit.correcao.original } : tit, regra, dataPagamento);
	return {
		...c,
		juros: Number(tit.juros) > 0 ? b.r2(tit.juros) : c.juros,
		multa: Number(tit.multa) > 0 ? b.r2(tit.multa) : c.multa,
	};
}

module.exports = { diasDeAtraso, calcular, regras, sugestao };
