/*
 * Imobiliária > Contratos de locação: cálculo das parcelas, dos descontos e do 13º, sem banco (SAX desktop:
 * IMOBILIARIA/forms_cadastro/u_cadastrolocacoes.pas — sbAtualizarParcelasClick e GerarParcelasRegistro — e
 * data_module/u_dm_Locacao.pas — RetornaDataValida e VerificarValorDesconto, revisados em 12/11/2026).
 *
 * Datas sempre como texto 'AAAA-MM-DD' (contas feitas em UTC, sem fuso).
 *   - Períodos: a 1ª parcela vai do início da vigência até o dia de fechamento (do mês, ou do mês seguinte se o dia de
 *     fechamento já passou); as seguintes vão do dia seguinte ao fechamento anterior até o próximo fechamento; a última
 *     termina no fim da vigência.
 *   - Valor: parcela do meio = valor mensal do imóvel; 1ª e última são proporcionais aos dias (mais de 30 dias: valor /
 *     dias por dia; até 30: valor / 30 por dia; 28 a 30 dias contam como 30 = mês inteiro).
 *   - Vencimento: no dia de vencimento do mês seguinte ao início da vigência + (parcela - 1); quando o dia de vencimento
 *     é maior que o dia do fim do período, no mês do fim do período (dia ajustado ao fim do mês, como RetornaDataValida).
 *   - Desconto MENSAL (valor ou percentual por mês): proporcional aos dias do período cobertos pela vigência do
 *     desconto; parcela de 28 dias ou mais vale o mês inteiro, menor vale 1/30 por dia; vários descontos somam, sem
 *     passar do valor da parcela.
 *   - 13º: quando o contrato calcula 13º e o vencimento da parcela cai em janeiro, um décimo com o valor da parcela.
 *   - Na alteração, parcelas que não estão em aberto (faturadas ou em prévia) ficam como estão; as abertas são
 *     recalculadas a partir do fim da última mantida.
 */

const DIA = 86400000;

const paraData = (iso) => {
	const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number);
	return new Date(Date.UTC(a, m - 1, d));
};
const paraIso = (dt) => dt.toISOString().slice(0, 10);
const diasNoMes = (ano, mes) => new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate(); // mes 0-11
const diasEntre = (a, b) => Math.round((paraData(b) - paraData(a)) / DIA);
const somarDias = (iso, n) => paraIso(new Date(paraData(iso).getTime() + n * DIA));
const diaDe = (iso) => paraData(iso).getUTCDate();
const mesDe = (iso) => paraData(iso).getUTCMonth() + 1;
const arred = (v) => Math.round((Number(v) + Number.EPSILON) * 100) / 100;

/** IncMonth do Delphi: soma meses e ajusta o dia ao fim do mês. */
function somarMeses(iso, n) {
	const d = paraData(iso);
	const alvo = d.getUTCMonth() + n;
	const ano = d.getUTCFullYear() + Math.floor(alvo / 12);
	const mes = ((alvo % 12) + 12) % 12;
	return paraIso(new Date(Date.UTC(ano, mes, Math.min(d.getUTCDate(), diasNoMes(ano, mes)))));
}

/** RetornaDataValida: o dia informado no mês da data de referência, limitado ao último dia do mês. */
function dataValida(dia, referencia) {
	const d = paraData(referencia);
	const ano = d.getUTCFullYear();
	const mes = d.getUTCMonth();
	return paraIso(new Date(Date.UTC(ano, mes, Math.min(Math.max(Number(dia) || 1, 1), diasNoMes(ano, mes)))));
}

/** Fim do período que começa em `inicio` (próximo dia de fechamento). */
function fimDoPeriodo(diaFechamento, inicio) {
	return diaFechamento <= diaDe(inicio) ? dataValida(diaFechamento, somarMeses(inicio, 1)) : dataValida(diaFechamento, inicio);
}

/** Períodos da vigência: [{ parcela, inicio, fim }]. */
function periodos({ vigencia_inicial: ini, vigencia_final: fim, dia_fechamento: fech }) {
	const lista = [];
	let inicio = ini;
	while (inicio <= fim && lista.length < 600) {
		let final = fimDoPeriodo(fech, inicio);
		if (final > fim) final = fim;
		lista.push({ parcela: lista.length + 1, inicio, fim: final });
		inicio = somarDias(final, 1);
	}
	return lista;
}

const DIAS_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const diaSemana = (iso) => DIAS_SEMANA[paraData(iso).getUTCDay()];

/** Desconto da parcela (VerificarValorDesconto). descontos: do imóvel. Devolve { valor, dias }. */
function desconto(descontos, valorParcela, inicio, fim) {
	const diasParcela = diasEntre(inicio, fim) + 1;
	if (diasParcela <= 0) return { valor: 0, dias: 0 };
	const fracaoMes = diasParcela >= 28 ? 1 : diasParcela / 30;
	let total = 0;
	let dias = 0;
	for (const d of descontos) {
		const a = d.vigencia_inicial > inicio ? d.vigencia_inicial : inicio;
		const b = d.vigencia_final < fim ? d.vigencia_final : fim;
		if (!a || !b || b < a) continue;
		const cobertos = diasEntre(a, b) + 1;
		let v = 0;
		if (Number(d.valor_desconto) > 0) v = Number(d.valor_desconto) * fracaoMes * (cobertos / diasParcela);
		else if (Number(d.perc_desconto) > 0) v = ((valorParcela * Number(d.perc_desconto)) / 100) * (cobertos / diasParcela);
		if (v > 0) { total += v; dias += cobertos; }
	}
	if (total > valorParcela) total = valorParcela;
	if (dias > diasParcela) dias = diasParcela;
	if (dias === diasParcela && dias >= 28 && dias <= 30) dias = 30;
	return { valor: arred(total), dias };
}

/**
 * Calcula as parcelas e os décimos de todos os imóveis.
 * dados: { vigencia_inicial, vigencia_final, dia_fechamento, dia_vencimento, calcular_13, imoveis: [{ imovel, tipo_imovel,
 *   nome, valor_locacao }], descontos: [{ imovel, tipo_imovel, vigencia_inicial, vigencia_final, valor_desconto, perc_desconto }] }
 * existentes: parcelas do banco (alteração) — as que não estão em aberto ('F', 'P') ficam como estão.
 * Devolve { parcelas, decimos, quantidade }.
 */
function calcular(dados, existentes = [], { hoje = paraIso(new Date()) } = {}) {
	const lista = periodos(dados);
	const fech = Number(dados.dia_fechamento);
	const venc = Number(dados.dia_vencimento);
	const parcelas = [];
	const decimos = [];
	const obs = `${existentes.length ? 'Recálculo' : 'Calculado'} em ${hoje.split('-').reverse().join('/')}`;

	for (const im of dados.imoveis) {
		const tipo = im.tipo_imovel === 'S' ? 'S' : 'B';
		const valorMensal = Number(im.valor_locacao) || 0;
		const descontosImovel = (dados.descontos || []).filter((d) => Number(d.imovel) === Number(im.imovel) && (d.tipo_imovel === 'S' ? 'S' : 'B') === tipo);
		let fimAnterior = null;
		let periodo = 1;
		for (let i = 1; i <= lista.length; i++) {
			const mantida = existentes.find((p) => Number(p.imovel) === Number(im.imovel) && (p.tipo_imovel === 'S' ? 'S' : 'B') === tipo
				&& Number(p.parcela) === i && ['F', 'P'].includes(p.situacao));
			if (mantida) {
				parcelas.push({ ...mantida, mantida: 'S' });
				fimAnterior = mantida.fim;
				periodo += 1;
				continue;
			}
			const inicio = i === 1 ? dados.vigencia_inicial : somarDias(fimAnterior || lista[i - 2].fim, 1);
			if (inicio > dados.vigencia_final) break;
			let fim = fimDoPeriodo(fech, inicio);
			const ultima = fim >= dados.vigencia_final;
			if (fim > dados.vigencia_final) fim = dados.vigencia_final;
			let dias = diasEntre(inicio, fim) + 1;
			let bruto = valorMensal;
			if (i === 1 || ultima) {
				const porDia = dias > 30 ? valorMensal / dias : valorMensal / 30;
				if (dias >= 28 && dias <= 30) dias = 30;
				bruto = dias * porDia;
			}
			bruto = arred(bruto);

			periodo += 1;
			const base = venc > diaDe(fim) ? fim : somarMeses(dados.vigencia_inicial, periodo - 1);
			const vencimento = dataValida(venc, base);
			const desc = desconto(descontosImovel, bruto, inicio, fim);
			const valor = arred(bruto - desc.valor);
			parcelas.push({
				parcela: i, imovel: Number(im.imovel), tipo_imovel: tipo, imovel_nome: im.nome || '', inicio, fim, dias,
				dias_desconto: desc.dias, valor_bruto: bruto, valor_desconto: desc.valor, valor, vencimento,
				dia_semana: diaSemana(vencimento), situacao: 'A', observacao: obs, alterou_vencimento: 'N',
			});
			if (dados.calcular_13 === 'S' && mesDe(vencimento) === 1) {
				decimos.push({ parcela: i, imovel: Number(im.imovel), tipo_imovel: tipo, imovel_nome: im.nome || '', valor, vencimento, inicio, fim, situacao: 'A' });
			}
			fimAnterior = fim;
			if (ultima) break;
		}
	}
	parcelas.sort((a, b) => a.parcela - b.parcela || a.imovel - b.imovel);
	decimos.sort((a, b) => a.parcela - b.parcela || a.imovel - b.imovel);
	return { parcelas, decimos, quantidade: lista.length };
}

/** 13º das parcelas finais (as em aberto, com vencimento em janeiro). */
function decimosDas(parcelas, calcular13) {
	if (calcular13 !== 'S') return [];
	return parcelas.filter((p) => p.situacao === 'A' && mesDe(p.vencimento) === 1).map((p) => ({
		parcela: p.parcela, imovel: p.imovel, tipo_imovel: p.tipo_imovel, imovel_nome: p.imovel_nome || '', valor: p.valor,
		vencimento: p.vencimento, inicio: p.inicio, fim: p.fim, situacao: 'A',
	}));
}

module.exports = { calcular, decimosDas, desconto, periodos, dataValida, somarMeses, somarDias, diasEntre, diaSemana, arred };
