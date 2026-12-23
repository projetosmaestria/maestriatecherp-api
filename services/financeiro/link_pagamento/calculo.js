/*
 * Contas da geração do link de pagamento (uLinkPagamento.pas e uLinkPagamentoAgrupado.pas do desktop), sem banco.
 *
 *   valores()        título avulso: total = título + juros - desconto; com o total digitado, a diferença para o título
 *                    vira juros (maior) ou desconto (menor)
 *   desmembrar()     vários títulos, cobrando uma parte: a parcela LINK vence hoje com o valor cobrado e o restante vira
 *                    N parcelas em dias úteis; juros e desconto entram só no restante, rateados pelo valor de cada parcela
 *   baixaDireta()    vários títulos cobrados de uma vez, sem título novo: o rateio é feito na efetivação
 *
 * Os cálculos são em centavos inteiros: o centavo que sobra vai para a última parcela, como no desktop.
 */

const { ErroLink } = require('./comum');

const cent = (v) => Math.round((Number(v) || 0) * 100);
const reais = (c) => Math.round(c) / 100;
const MAX_PARCELAS = 120;

const dataIso = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
const competencia = (iso) => `${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

function dataValida(v) {
	const s = String(v || '').slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
	const d = new Date(`${s}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && dataIso(d) === s ? s : '';
}

/** Soma dias à data e pula sábado e domingo (o desktop não considera feriado). */
function diaUtil(iso, dias = 0) {
	const d = new Date(`${iso}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + dias);
	while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
	return dataIso(d);
}

function naoNegativo(v, rotulo) {
	const c = v === undefined || v === null || v === '' ? 0 : cent(v);
	if (!Number.isFinite(Number(v || 0)) || c < 0) throw new ErroLink(422, `${rotulo} não pode ser negativo.`);
	return c;
}

/** Valores do link de um título. `total` informado manda; senão vale título + juros - desconto. */
function valores({ titulo, juros = 0, desconto = 0, total = null }) {
	const t = cent(titulo);
	let j = naoNegativo(juros, 'O valor dos juros');
	let d = naoNegativo(desconto, 'O valor do desconto');
	if (total !== null && total !== undefined && total !== '') {
		const informado = cent(total);
		if (!(informado > 0)) throw new ErroLink(422, 'Informe um valor maior que zero.');
		if (informado !== t + j - d) {
			j = Math.max(informado - t, 0);
			d = Math.max(t - informado, 0);
		}
	}
	const cobrado = t + j - d;
	if (!(cobrado > 0)) throw new ErroLink(422, 'O desconto não pode ser maior ou igual ao valor do título mais os juros.');
	return { valor_link: reais(t), juros: reais(j), desconto: reais(d), valor_cobrado: reais(cobrado) };
}

/** Divide um total em partes iguais (centavos na última). */
function dividir(total, partes) {
	const base = Math.floor(total / partes);
	return Array.from({ length: partes }, (_, i) => (i === partes - 1 ? total - base * (partes - 1) : base));
}

/** Rateia um total na proporção dos pesos (a sobra fica no último). */
function ratear(total, pesos) {
	const soma = pesos.reduce((s, p) => s + p, 0);
	let usado = 0;
	return pesos.map((p, i) => {
		const v = i === pesos.length - 1 ? total - usado : (soma > 0 ? Math.round((total * p) / soma) : 0);
		usado += v;
		return v;
	});
}

const inteiro = (v, padrao) => (v === undefined || v === null || v === '' ? padrao : Number(v));

/**
 * Cobra uma parte pelo link e parcela o restante (montarConfiguracao). `vencimentos` (opcional) traz a data de cada parcela
 * do restante; vazio = a sugerida. Devolve { total, valor_link, valor_cobrado, juros, desconto, dias, intervalo, parcelas }.
 */
function desmembrar({ titulos, valorLink, parcelas = 1, dias = 30, intervalo = 30, juros = 0, desconto = 0, vencimentos = [], documento, hoje }) {
	const total = titulos.reduce((s, t) => s + cent(t.valor), 0);
	const link = cent(valorLink);
	if (!(link > 0)) throw new ErroLink(422, 'Informe o valor do link (maior que zero).');
	if (link > total) throw new ErroLink(422, 'O valor do link não pode ser maior que o total dos títulos.');
	const restante = total - link;
	const j = naoNegativo(juros, 'O valor dos juros');
	const d = naoNegativo(desconto, 'O valor do desconto');
	if (!restante && (j || d)) throw new ErroLink(422, 'Sem valor restante não há parcela para receber os juros e o desconto: cobre o total pela baixa direta.');
	const quantidade = inteiro(parcelas, 1);
	const primeiro = inteiro(dias, 30);
	const entre = inteiro(intervalo, 30);
	if (restante) {
		if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > MAX_PARCELAS) throw new ErroLink(422, `Informe de 1 a ${MAX_PARCELAS} parcelas para o restante.`);
		if (!Number.isInteger(primeiro) || primeiro < 0 || primeiro > 3650) throw new ErroLink(422, 'Os dias para o primeiro vencimento devem ser um número inteiro, zero ou maior.');
		if (!Number.isInteger(entre) || entre < 0 || entre > 3650) throw new ErroLink(422, 'O intervalo entre as parcelas deve ser um número inteiro, zero ou maior.');
	}
	const base = String(documento || '').trim().slice(0, 44);
	const lista = [{
		tipo: 'LINK', parcela: 1, documento: `${base}/1`, nominal: reais(link), juros: 0, desconto: 0, valor: reais(link), vencimento: hoje, competencia: competencia(hoje),
	}];
	if (restante) {
		const nominais = dividir(restante, quantidade);
		const js = ratear(j, nominais);
		const ds = ratear(d, nominais);
		nominais.forEach((nominal, i) => {
			const informado = vencimentos && vencimentos[i];
			const escolhido = informado ? dataValida(informado) : '';
			if (informado && !escolhido) throw new ErroLink(422, `Vencimento inválido na parcela ${i + 2}.`);
			if (escolhido && escolhido < hoje) throw new ErroLink(422, `O vencimento da parcela ${i + 2} não pode ser anterior a hoje.`);
			const vencimento = escolhido ? diaUtil(escolhido) : diaUtil(hoje, primeiro + i * entre);
			const valor = nominal + js[i] - ds[i];
			if (!(valor > 0)) throw new ErroLink(422, `A parcela ${i + 2} ficou sem valor: diminua o desconto ou o número de parcelas.`);
			lista.push({
				tipo: 'RESTANTE', parcela: i + 2, documento: `${base}/${i + 2}`, nominal: reais(nominal), juros: reais(js[i]), desconto: reais(ds[i]), valor: reais(valor),
				vencimento, competencia: competencia(vencimento),
			});
		});
	}
	return {
		modo: 'desmembrar', total: reais(total), valor_link: reais(link), valor_cobrado: reais(link), juros: reais(j), desconto: reais(d),
		dias: restante ? primeiro : 0, intervalo: restante ? entre : 0, parcelas: lista, total_novos: reais(lista.reduce((s, p) => s + cent(p.valor), 0)),
	};
}

/**
 * Cobra todos os títulos pelo link, sem gerar título novo (montarConfiguracaoBaixaDireta). Juros e desconto não
 * informados saem da diferença entre o valor cobrado e o total. `confere` = false quando o valor cobrado não bate com
 * títulos + juros - desconto (a tela pede confirmação, como o desktop).
 */
function baixaDireta({ titulos, valorCobrado = null, juros = null, desconto = null }) {
	const total = titulos.reduce((s, t) => s + cent(t.valor), 0);
	const vazio = (v) => v === null || v === undefined || v === '';
	const cobrado = vazio(valorCobrado) ? total + naoNegativo(juros, 'O valor dos juros') - naoNegativo(desconto, 'O valor do desconto') : cent(valorCobrado);
	if (!(cobrado > 0)) throw new ErroLink(422, 'Informe o valor a cobrar (maior que zero).');
	const j = vazio(juros) && vazio(desconto) ? Math.max(cobrado - total, 0) : naoNegativo(juros, 'O valor dos juros');
	const d = vazio(juros) && vazio(desconto) ? Math.max(total - cobrado, 0) : naoNegativo(desconto, 'O valor do desconto');
	if (!(total + j - d > 0)) throw new ErroLink(422, 'O desconto não pode ser maior ou igual ao total dos títulos mais os juros.');
	return {
		modo: 'baixa_direta', total: reais(total), valor_link: reais(total), valor_cobrado: reais(cobrado), juros: reais(j), desconto: reais(d),
		dias: 0, intervalo: 0, parcelas: [], total_novos: 0, confere: cobrado === total + j - d, valor_esperado: reais(total + j - d),
	};
}

module.exports = { valores, desmembrar, baixaDireta, diaUtil, dataValida, dividir, ratear, cent, reais, MAX_PARCELAS };
