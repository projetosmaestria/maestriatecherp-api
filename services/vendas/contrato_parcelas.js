/*
 * Parcelas de um contrato de venda (cad_orca TIPO 4) pela vigência e periodicidade, como o SAX desktop
 * (VENDAS/CadOrcamentos.pas: GeraParcelas 24415-24690, Simulacao 20943, parcela proporcional 4422-4570).
 *
 * Regras do desktop:
 *   - periodicidade (FORMA_PAGTO_CONTRATO): Q quinzenal, M mensal (1 mês), B bimestral (2), T trimestral (3), S semestral (6), A anual (12);
 *   - o primeiro vencimento é o "dia de vencimento" (INTERVALO_PARCELAS com DIA_INTERVALO = 'D') do mês do início da
 *     vigência; se o início já passou desse dia, vai para o mês seguinte; dia que não existe no mês = último dia do mês;
 *   - uma parcela a cada período enquanto o vencimento não passar do fim da vigência;
 *   - quinzenal: dois vencimentos por mês (o dia de vencimento e o segundo dia);
 *   - o valor de cada parcela é o valor do contrato (o total do contrato é a mensalidade), não o total dividido;
 *   - com PARCELA_PROPORCIONAL_CONTRATO = S, a primeira e a última parcela são proporcionais aos dias do período
 *     (valor / 30 × dias, cheio a partir de 30 dias), contados pelo "dia limite" (DIA_LIMITE_PARCELAS_CONTRATO).
 *
 * Funções puras (sem banco): usadas pela simulação da tela (POST /pedidos_venda/contratos/parcelas), pela gravação
 * (conferência MSG_079), pela renovação e pelos testes.
 */

const PERIODOS = { Q: 1, M: 1, B: 2, T: 3, S: 6, A: 12 };
const NOMES_PERIODO = { Q: 'Quinzenal', M: 'Mensal', B: 'Bimestral', T: 'Trimestral', S: 'Semestral', A: 'Anual' };

const arred = (v) => Math.round((Number(v) || 0) * 100) / 100;
const pad = (n) => String(n).padStart(2, '0');
const dataValida = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && String(v) > '1900-01-01';

function partes(iso) {
	const [a, m, d] = iso.split('-').map(Number);
	return { a, m, d };
}
const iso = (a, m, d) => `${a}-${pad(m)}-${pad(d)}`;
const ultimoDia = (a, m) => new Date(Date.UTC(a, m, 0)).getUTCDate();

/** Soma meses mantendo o dia (IncMonth do Delphi: dia que não existe vira o último dia do mês). */
function somarMeses(data, meses) {
	const { a, m, d } = partes(data);
	const total = a * 12 + (m - 1) + meses;
	const na = Math.floor(total / 12);
	const nm = (total % 12) + 1;
	return iso(na, nm, Math.min(d, ultimoDia(na, nm)));
}

/** O dia D do mês de `data` (dia que não existe = último dia do mês). */
function noDia(data, dia) {
	const { a, m } = partes(data);
	return iso(a, m, Math.min(dia, ultimoDia(a, m)));
}

/** Dias entre duas datas (DaysBetween do Delphi: sempre positivo). */
function diasEntre(x, y) {
	return Math.abs(Math.round((Date.parse(`${x}T00:00:00Z`) - Date.parse(`${y}T00:00:00Z`)) / 86400000));
}

/**
 * Períodos da parcela proporcional (defineParcelasProporcionaisContrato, CadOrcamentos.pas:4422-4479): quantidade de
 * dias de cada parcela, do início ao fim da vigência. Com dia limite depois do dia do início, o primeiro período vai
 * até o dia limite e os seguintes andam mês a mês nesse dia (dia que não existe no mês = último dia, sem perder o dia
 * limite nos meses seguintes). Diferenças em relação ao desktop: a última parcela conta o início e o fim (o desktop
 * tirava 1 dia) e o dia limite que não existe no mês (ex.: 30 em fevereiro) não interrompe o cálculo.
 */
function diasProporcionais(inicio, fim, diaLimite) {
	const lista = [];
	let primeira = inicio;
	let ancora = partes(inicio).d;
	let passo = 0; // meses desde a âncora
	let base = inicio;
	for (let volta = 0; volta < 600; volta++) {
		const proxima = noDia(somarMeses(noDia(base, 1), passo + 1), ancora);
		const dia = partes(primeira).d;
		if (proxima > fim) {
			lista.push(Math.max(Math.min(diasEntre(fim, primeira) + 1, 30), 0));
			break;
		}
		if (volta === 0 && diaLimite > dia) {
			const { a, m } = partes(primeira);
			const corte = iso(a, m, Math.min(diaLimite, ultimoDia(a, m)));
			lista.push(Math.min(diasEntre(corte, primeira), 30));
			primeira = corte;
			base = corte;
			ancora = diaLimite;
			passo = 0;
		} else {
			lista.push(Math.min(diasEntre(proxima, primeira) + 1, 30));
			primeira = proxima;
			passo++;
		}
		if (proxima === fim) break;
	}
	return lista;
}

/** Valor proporcional: cheio a partir de 30 dias; senão valor / 30 × dias. */
function valorProporcional(valor, dias) {
	return dias >= 30 ? arred(valor) : arred((valor / 30) * dias);
}

/**
 * Gera as parcelas do contrato.
 * @param {object} p
 * @param {string} p.inicio  início da vigência (AAAA-MM-DD)
 * @param {string} p.fim     fim da vigência
 * @param {string} p.periodicidade  Q|M|B|T|S|A
 * @param {number} p.dia     dia de vencimento (1-31)
 * @param {number} [p.dia2]  segundo dia de vencimento (quinzenal)
 * @param {number} [p.diaLimite]  dia limite da parcela proporcional
 * @param {number} p.valor   valor do contrato (mensalidade)
 * @param {boolean} [p.proporcional]  PARCELA_PROPORCIONAL_CONTRATO = S
 * @param {number} [p.tipoRecebimento]
 * @returns {{ parcelas: {parcela, vencimento, valor, tipo_receb}[], erros: string[] }}
 */
function gerar(p) {
	const erros = [];
	const per = String(p.periodicidade || '').toUpperCase();
	const dia = parseInt(p.dia, 10) || 0;
	const dia2 = parseInt(p.dia2, 10) || 0;
	const valor = Number(p.valor) || 0;
	if (!dataValida(p.inicio) || !dataValida(p.fim)) erros.push('É necessário informar o período de vigência para poder gravar.');
	else if (p.fim < p.inicio) erros.push('O fim da vigência não pode ser antes do início.');
	if (!PERIODOS[per]) erros.push('Escolha a periodicidade (quinzenal, mensal, bimestral, trimestral, semestral ou anual).');
	if (!(dia >= 1 && dia <= 31)) erros.push('Informe o dia de vencimento (1 a 31).');
	if (per === 'Q' && !(dia2 >= 1 && dia2 <= 31 && dia2 !== dia)) erros.push('Contrato quinzenal: informe o segundo dia de vencimento, diferente do primeiro.');
	if (!(valor > 0)) erros.push('O contrato está sem valor: inclua os itens antes de gerar as parcelas.');
	if (erros.length) return { parcelas: [], erros };

	// Primeiro vencimento: o dia D do mês do início; se o início já passou dele, o mês seguinte
	let base = p.inicio;
	if (partes(p.inicio).d > dia) base = somarMeses(noDia(p.inicio, 1), 1);
	const vencimentos = [];
	if (per === 'Q') {
		const [d1, d2] = [dia, dia2].sort((x, y) => x - y);
		for (let k = 0; k < 600; k++) {
			// Quinzenal: os dois dias de cada mês a partir do mês do início (o que cair antes do início não entra)
			const mes = somarMeses(noDia(p.inicio, 1), k);
			if (noDia(mes, 1) > p.fim) break;
			for (const d of [d1, d2]) {
				const v = noDia(mes, d);
				if (v >= p.inicio && v <= p.fim) vencimentos.push(v);
			}
		}
	} else {
		const passo = PERIODOS[per];
		const primeiro = noDia(base, dia);
		for (let k = 0; k < 600; k++) {
			const v = noDia(somarMeses(noDia(primeiro, 1), k * passo), dia);
			if (v > p.fim) break;
			vencimentos.push(v);
		}
	}

	const proporcional = !!p.proporcional;
	let valores = vencimentos.map(() => arred(valor));
	if (proporcional) {
		const dias = diasProporcionais(p.inicio, p.fim, parseInt(p.diaLimite, 10) || 0);
		// Com a parcela proporcional, a quantidade é a dos períodos (desktop: Length(listaParcelaProporcionalContrato))
		if (dias.length && per !== 'Q') {
			while (vencimentos.length < dias.length) vencimentos.push(noDia(somarMeses(noDia(vencimentos[vencimentos.length - 1] || base, 1), PERIODOS[per]), dia));
			vencimentos.length = dias.length;
			// A parcela que passaria do fim da vigência (o período a mais do dia limite) vence no fim da vigência
			for (let i = 0; i < vencimentos.length; i++) if (vencimentos[i] > p.fim) vencimentos[i] = p.fim;
		}
		valores = vencimentos.map(() => arred(valor));
		if (vencimentos.length === 1) {
			valores[0] = valorProporcional(valor, Math.min(diasEntre(p.fim, p.inicio) + 1, 30));
		} else if (vencimentos.length > 1) {
			valores[0] = valorProporcional(valor, dias[0] ?? 30);
			valores[valores.length - 1] = valorProporcional(valor, dias[dias.length - 1] ?? 30);
		}
		// Parcelas levadas para o fim da vigência no mesmo dia viram uma só, com a soma (sem duas cobranças no mesmo dia)
		for (let i = vencimentos.length - 1; i > 0; i--) {
			if (vencimentos[i] === vencimentos[i - 1]) {
				valores[i - 1] = arred(valores[i - 1] + valores[i]);
				vencimentos.splice(i, 1);
				valores.splice(i, 1);
			}
		}
	}
	if (!vencimentos.length) erros.push('Nenhum vencimento cabe na vigência: confira o dia de vencimento e as datas.');
	const tipo = parseInt(p.tipoRecebimento, 10) || 0;
	return {
		parcelas: vencimentos.map((v, i) => ({ parcela: i + 1, vencimento: v, valor: valores[i], tipo_receb: tipo })),
		erros,
	};
}

/**
 * Conferência da gravação (CadOrcamentos.pas:17307-17318, MSG_079): sem a parcela proporcional, cada parcela tem o
 * valor do contrato (a média das parcelas = total do contrato). Devolve a mensagem de erro ou ''.
 */
function conferirValores(parcelas, total, proporcional) {
	if (proporcional || !parcelas.length) return '';
	const media = arred(parcelas.reduce((s, p) => s + (Number(p.valor) || 0), 0) / parcelas.length);
	return Math.abs(media - arred(total)) > 0.01
		? 'O valor das parcelas não coincide com o valor do contrato (cada parcela é o valor do contrato). Gere as parcelas de novo.'
		: '';
}

/**
 * Segundo dia de vencimento do contrato quinzenal. O desktop não grava esse dia (edtDiaVenctoParcela de
 * CadOrcamentos.pas não é ligado a coluna: ao escolher "Quinzenal" ele vira o dia de vencimento + 15); aqui ele é
 * lido das parcelas gravadas: o dia de vencimento mais frequente, fora o primeiro. Sem parcelas, o dia + 15 do desktop.
 * @param {number[]} diasParcelas  dia do mês de cada vencimento (par_orca.VENCIMENTO)
 * @param {number} dia  dia de vencimento gravado (INTERVALO_PARCELAS)
 */
function segundoDia(diasParcelas, dia) {
	const d1 = parseInt(dia, 10) || 0;
	const contagem = new Map();
	for (const x of diasParcelas || []) {
		const d = parseInt(x, 10) || 0;
		if (d >= 1 && d <= 31 && d !== d1) contagem.set(d, (contagem.get(d) || 0) + 1);
	}
	const [maisFrequente] = [...contagem.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
	if (maisFrequente) return maisFrequente[0];
	return d1 ? Math.min(d1 + 15, 30) : null; // no desktop o segundo dia vai até 30 (MaxValue do edtDiaVenctoParcela)
}

module.exports = { gerar, conferirValores, diasProporcionais, valorProporcional, somarMeses, segundoDia, PERIODOS, NOMES_PERIODO };
