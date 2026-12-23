const { r2, r7, n } = require('./regras');

/*
 * Ressarcimento de ICMS ST no Paraná: as contas do ADRC-ST, sem banco (docs/sped_fiscal/adrc_st.md; manual 1.6, registros
 * 1100, 1110, 1120 e 1300 a 1320). O valor da apuração é o que o validador da Receita recalcula, com os mesmos
 * arredondamentos: quantidades com 3 casas, valores com 2 e o imposto médio por unidade também com 2.
 */

const FOLGA = 0.0005;
const ALIQUOTA_FECOP = 2; // única aceita pelo validador (B11-10)
const ZONA_FRANCA = /^6(109|110)$/; // vendas aceitas sem ICMS destacado (I15-10)
const r3 = (v) => Math.round((n(v) + Number.EPSILON) * 1000) / 1000;
const liquida = (x) => r3(r3(x.quantidade) - r3(x.quantidade_devolvida));
const somar = (lista, valor) => lista.reduce((t, x) => t + valor(x), 0);
const mesDe = (data) => String(data).slice(0, 7);

/** A recuperação depende do débito da venda (NPF 3/2020, art. 10, IV). */
const semDebito = (s) => !(n(s.icms_destacado) > 0) && !ZONA_FRANCA.test(String(s.cfop || ''));

/** Divide o total pelos pesos, em partes de 2 casas que somam o total exato e nunca ficam negativas. */
function ratear(total, pesos, arredondar = r2) {
	const soma = somar(pesos, n);
	let acumulado = 0;
	let anterior = 0;
	return pesos.map((p) => {
		acumulado += n(p);
		const ate = soma > 0 ? arredondar((total * acumulado) / soma) : 0;
		const parte = arredondar(ate - anterior);
		anterior = ate;
		return parte;
	});
}

/** Compra no arquivo: imposto suportado (próprio + ST + Fecop) e base, com a devolução do próprio mês. */
function linhaDaCompra(e) {
	const suportado = r2(n(e.valor_icms) + n(e.valor_st) + n(e.valor_fcp_st));
	const parte = n(e.quantidade) > 0 ? n(e.quantidade_devolvida) / n(e.quantidade) : 0;
	return { quantidade: r3(e.quantidade), base: r2(e.base_st), suportado, devolvida: r3(e.quantidade_devolvida), base_devolvida: r2(n(e.base_st) * parte), suportado_devolvido: r2(suportado * parte) };
}

/** Registros 1100 e 1300 de um produto. saidas e entradas = as que vão no arquivo. */
function totaisDoProduto(saidas, entradas) {
	const linhas = entradas.map(linhaDaCompra);
	const entrada = r3(somar(linhas, (l) => l.quantidade) - somar(linhas, (l) => l.devolvida)); // D02
	const base = r2(somar(linhas, (l) => l.base) - somar(linhas, (l) => l.base_devolvida));
	const suportado = r2(somar(linhas, (l) => l.suportado) - somar(linhas, (l) => l.suportado_devolvido)); // D05
	const base_media = entrada > 0 ? r2(base / entrada) : 0; // D04
	const imposto_medio = entrada > 0 ? r2(suportado / entrada) : 0; // D06
	const saida = r3(somar(saidas, liquida)); // H02
	const confronto = r2(saida * imposto_medio); // H04 e H05
	const fecop = entradas.some((e) => n(e.valor_fcp_st) > 0) ? r2(((base_media * ALIQUOTA_FECOP) / 100) * saida) : 0; // H07
	return { entrada, saida, suportado, base_media, imposto_medio, confronto, fecop, recuperar: r2(confronto - fecop) }; // H06
}

/** Compras do produto que vão no arquivo: todas do mês e, se não cobrirem as vendas declaradas, as dos meses anteriores. */
function comprasDoArquivo(entradas, necessaria, mes) {
	const lista = entradas.filter((e) => mesDe(e.data) <= mes);
	const usadas = [];
	let quantidade = 0;
	const cobre = () => quantidade > 0 && quantidade >= necessaria - FOLGA;
	for (const m of [...new Set(lista.map((e) => mesDe(e.data)))].sort().reverse()) {
		if (cobre()) break;
		for (const e of lista.filter((x) => mesDe(x.data) === m)) { usadas.push(e); quantidade = r3(quantidade + liquida(e)); }
	}
	return { usadas, cobre: cobre() };
}

const vazio = { valor_icms: 0, valor_st: 0, valor_fcp_st: 0, consumo: [] };

/**
 * saidas = vendas para outra UF emitidas no mês [{ id_mvto, produto, cfop, quantidade, quantidade_devolvida, icms_destacado }];
 * entradas = compras com ST [{ id, produto, data, quantidade, quantidade_devolvida, origem, base_st, valores }]. O total de
 * cada produto é o do registro 1300; itens e compras recebem a parte deles, só para conferência.
 */
function calcular(uf, saidas, entradas, { mes }) {
	const resultado = new Map();
	const comDebito = [];
	for (const s of saidas) {
		if (semDebito(s)) resultado.set(s.id_mvto, { ...s, ...vazio, situacao: 'SEM_ICMS_DESTACADO' });
		else comDebito.push(s);
	}
	for (const produto of new Set(comDebito.map((s) => s.produto))) {
		const itens = comDebito.filter((s) => s.produto === produto);
		const { usadas, cobre } = comprasDoArquivo(entradas.filter((e) => e.produto === produto), somar(itens, liquida), mes);
		const semValor = usadas.filter((e) => e.origem === 'PENDENTE').map((e) => e.id);
		if (semValor.length || !cobre) {
			for (const s of itens) resultado.set(s.id_mvto, { ...s, ...vazio, situacao: semValor.length ? 'ENTRADA_SEM_VALOR' : 'SALDO_INSUFICIENTE', entradas_pendentes: semValor });
			continue;
		}
		const t = totaisDoProduto(itens, usadas);
		const pesos = usadas.map(liquida);
		const proprio = somar(usadas, (e) => (n(e.valor_icms) * liquida(e)) / (r3(e.quantidade) || 1));
		const icms = t.suportado > 0 ? Math.min(t.recuperar, r2((t.confronto * proprio) / t.suportado)) : 0;
		const totais = { valor_icms: icms, valor_st: r2(t.recuperar - icms), valor_fcp_st: t.fecop };
		const porItem = Object.fromEntries(Object.entries(totais).map(([c, v]) => [c, ratear(v, itens.map(liquida))]));
		itens.forEach((s, i) => {
			const valores = Object.fromEntries(Object.keys(totais).map((c) => [c, porItem[c][i]]));
			const partes = Object.fromEntries(Object.entries(valores).map(([c, v]) => [c, ratear(v, pesos)]));
			const quantidades = ratear(liquida(s), pesos, r7);
			const consumo = usadas.map((e, k) => ({ id_entrada: e.id, quantidade: quantidades[k], valor_icms: partes.valor_icms[k], valor_st: partes.valor_st[k], valor_fcp_st: partes.valor_fcp_st[k] }));
			resultado.set(s.id_mvto, { ...s, ...valores, situacao: 'CALCULADO', consumo });
		});
	}
	return saidas.map((s) => resultado.get(s.id_mvto));
}

/**
 * Liga as devoluções aos itens de origem. devolucoes = [{ numero, produto, quantidade, data, nota_item, nota_cabecalho,
 * notas_referidas: [] }]; itens = [{ id_mvto, id_nota, produto, data, quantidade }]. Só conta a do mesmo mês do item (NPF
 * 3/2020, art. 9º, § 2º). Devolve porItem (Map id_mvto → quantidade), ligacoes (cada devolução com o item que ela abate:
 * { devolucao, id_mvto, quantidade }), outroMes e semOrigem (números das notas) e outraNota
 * (devoluções de notas que não estão em itens: { numero, produto, origens }).
 */
function casarDevolucoes(devolucoes, itens) {
	const porItem = new Map();
	const ligacoes = [];
	const outroMes = new Set();
	const semOrigem = new Set();
	const outraNota = [];
	for (const d of devolucoes) {
		const origens = [[n(d.nota_item)], [n(d.nota_cabecalho)], (d.notas_referidas || []).map(n)].map((l) => l.filter((x) => x > 0)).find((l) => l.length) || [];
		if (!origens.length) { semOrigem.add(d.numero); continue; }
		const candidatos = itens.filter((i) => origens.includes(i.id_nota) && i.produto === d.produto);
		if (!candidatos.length) { outraNota.push({ numero: d.numero, produto: d.produto, origens }); continue; }
		if (!candidatos.some((i) => mesDe(i.data) === mesDe(d.data))) outroMes.add(d.numero);
		let falta = n(d.quantidade);
		for (const i of candidatos.filter((x) => mesDe(x.data) === mesDe(d.data))) {
			const ja = n(porItem.get(i.id_mvto));
			const parte = Math.min(falta, r7(i.quantidade - ja));
			if (parte <= 0) continue;
			porItem.set(i.id_mvto, r7(ja + parte));
			ligacoes.push({ devolucao: d, id_mvto: i.id_mvto, quantidade: parte });
			falta = r7(falta - parte);
		}
	}
	return { porItem, ligacoes, outroMes: [...outroMes], semOrigem: [...semOrigem], outraNota };
}

/** Compra sem a base da retenção: alíquota interna sobre o valor da compra, ou sobre a base reduzida (NPF 3/2020, art. 9º, § 7º). */
function valoresPelaCompra({ total, base_reduzida: reduzida, aliquota, valor_fcp_st: fcp }) {
	const base = n(reduzida) > 0 ? Math.min(n(reduzida), n(total)) : n(total);
	return { origem: 'VALOR_COMPRA', responsavel: 'REMETENTE_INDIRETO', base_icms: r2(total), base_st: r2(base), aliquota_st: r2(aliquota), valor_icms: r2((base * n(aliquota)) / 100), valor_st: 0, valor_fcp_st: r2(fcp) };
}

module.exports = { ALIQUOTA_FECOP, comprasDoArquivo, calcular, totaisDoProduto, linhaDaCompra, ratear, casarDevolucoes, valoresPelaCompra, semDebito, r3 };
