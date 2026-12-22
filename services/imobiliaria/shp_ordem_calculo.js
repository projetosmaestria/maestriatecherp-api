/*
 * Shopping > Ordens de faturamento: o cálculo, sem banco (SAX desktop: SHOPPING/FuncoesShopping.pas, FaturamentoPrevia,
 * RateioCentavos e FaturamentoDefinitivo). Decisões em docs/shopping/README.md. Tudo em centavos inteiros.
 *
 * Como o desktop:
 *   - valor do box = valor da ordem x coeficiente do box, com 2 casas;
 *   - box com locação ativa na empresa: uma linha, do locatário. Sem locação: uma linha por proprietário, pela quota, e o
 *     último fica com a diferença de arredondamento;
 *   - os centavos que faltam ou sobram são acertados de 1 em 1 nas linhas de proprietário único, da menor para a maior,
 *     só nas que têm de 11 a 89 centavos.
 * Diferente do desktop:
 *   - o crédito abate a cobrança do mesmo box; crédito que cobre a cobrança inteira deixa o box fora da ordem;
 *   - diferença maior do que o acerto alcança não é distribuída: aparece inteira e impede o definitivo;
 *   - a nota leva só os itens dos seus boxes.
 */

const cent = (v) => { const x = (Number(v) || 0) * 100; return Math.sign(x) * Math.round(Number(Math.abs(x).toFixed(6))); };
const reais = (c) => c / 100;
const parte = (c, quota) => cent(reais(c) * (Number(quota) || 0) / 100);
const soma = (lista, f) => lista.reduce((t, x) => t + f(x), 0);

/** Divide um valor pelas quotas; o último fica com o que falta para fechar. */
function dividir(centavos, quotas) {
	let acumulado = 0;
	return quotas.map((q, i) => {
		if (i === quotas.length - 1) return centavos - acumulado;
		const v = parte(centavos, q);
		acumulado += v;
		return v;
	});
}

/**
 * Prévia da ordem.
 * @param {object} p
 * @param {number} p.valor valor da ordem
 * @param {number} p.servico serviço do condomínio ou da publicidade
 * @param {Array} p.boxes boxes ativos: { box, nome, coeficiente, locacao: { codigo, locatario, cliente, agrupar } | null, socios: [{ codigo, nome, quota, cliente }] }
 * @param {Array} p.extras extras que cabem na ordem: { id, box, servico, valor, deb_cre }
 * @returns {{ linhas, extras, diferenca, total_calculado, total_extras, pendencias, avisos }} linhas em reais; `extras` =
 *   os que entraram; pendencias impedem o definitivo, avisos não.
 */
function calcularPrevia({ valor, servico, boxes, extras = [] }) {
	const linhas = [];
	const usados = [];
	const pendencias = [];
	const avisos = [];
	let foraPorCredito = 0;
	const somaCoef = Number(soma(boxes, (b) => Number(b.coeficiente) || 0).toFixed(6));
	if (Math.abs(somaCoef - 1) > 0.000001) avisos.push({ tipo: 'coeficiente', soma: somaCoef });

	for (const b of boxes) {
		const principal = cent((Number(valor) || 0) * (Number(b.coeficiente) || 0));
		const doBox = extras.filter((e) => Number(e.box) === Number(b.box)).map((e) => ({ ...e, centavos: e.deb_cre === 'C' ? -cent(e.valor) : cent(e.valor) }));
		const debitos = principal + soma(doBox.filter((e) => e.centavos > 0), (e) => e.centavos);
		const creditos = -soma(doBox.filter((e) => e.centavos < 0), (e) => e.centavos);
		if (!debitos && !creditos) continue;
		if (creditos >= debitos) {
			foraPorCredito += principal;
			avisos.push({ tipo: 'credito', box: b.box, nome: b.nome, debitos: reais(debitos), creditos: reais(creditos) });
			continue;
		}
		const cobrados = b.locacao
			? [{ locacao: b.locacao.codigo, locatario: b.locacao.locatario, socio: 0, cliente: b.locacao.cliente, quota: 100, agrupar: !!b.locacao.agrupar }]
			: (b.socios || []).filter((s) => s.codigo > 0).map((s) => ({ locacao: 0, locatario: 0, socio: s.codigo, nome: s.nome, cliente: s.cliente, quota: Number(s.quota) || 0, agrupar: false }));
		if (!cobrados.length) {
			pendencias.push({ tipo: 'sem_dono', box: b.box, nome: b.nome });
			continue;
		}
		const quotas = cobrados.map((c) => c.quota);
		const somaQuotas = Number(soma(quotas, (q) => q).toFixed(2));
		if (!b.locacao && Math.abs(somaQuotas - 100) > 0.001) avisos.push({ tipo: 'quota', box: b.box, nome: b.nome, soma: somaQuotas });
		cobrados.filter((c) => !(c.cliente > 0)).forEach((c) => pendencias.push({ tipo: c.locacao ? 'locatario' : 'sem_cliente', box: b.box, nome: b.nome, locacao: c.locacao, socio: c.socio, socio_nome: c.nome || '' }));

		const parcelas = [{ servico, extra: 0, centavos: principal }, ...doBox.map((e) => ({ servico: e.servico, extra: e.id, centavos: e.centavos }))]
			.map((i) => ({ ...i, partes: dividir(i.centavos, quotas) }));
		cobrados.forEach((c, k) => {
			const itens = parcelas.filter((i) => i.partes[k]).map((i) => ({ servico: i.servico, extra: i.extra, centavos: i.partes[k] }));
			if (!itens.length) return;
			linhas.push({
				box: b.box, box_nome: b.nome, locacao: c.locacao, locatario: c.locatario, socio: c.socio, cliente: c.cliente || 0, quota: c.quota, agrupar: c.agrupar,
				unico: !c.locacao && cobrados.length === 1, calculado: parcelas[0].partes[k], extra: soma(itens.filter((i) => i.extra), (i) => i.centavos), itens,
			});
		});
		usados.push(...doBox.map((e) => e.id));
	}

	const alvo = cent(valor) - foraPorCredito;
	const diferenca = acertarCentavos(linhas, alvo - soma(linhas, (l) => l.calculado));
	return {
		linhas: linhas.map((l) => ({ ...l, calculado: reais(l.calculado), extra: reais(l.extra), total: reais(l.calculado + l.extra), itens: l.itens.map((i) => ({ servico: i.servico, extra: i.extra, valor: reais(i.centavos) })) })),
		extras: usados, diferenca: reais(diferenca), fora_por_credito: reais(foraPorCredito),
		total_calculado: reais(soma(linhas, (l) => l.calculado)), total_extras: reais(soma(linhas, (l) => l.extra)), pendencias, avisos,
	};
}

/** RateioCentavos: acerta a diferença (em centavos) nas próprias linhas e devolve o que sobrou. */
function acertarCentavos(linhas, diferenca) {
	if (!diferenca) return 0;
	const candidatas = linhas.filter((l) => l.unico && l.calculado > 0 && l.calculado % 100 > 10 && l.calculado % 100 < 90).sort((a, b) => a.calculado - b.calculado);
	if (Math.abs(diferenca) > candidatas.length) return diferenca;
	const passo = Math.sign(diferenca);
	candidatas.slice(0, Math.abs(diferenca)).forEach((l) => {
		l.calculado += passo;
		l.itens.find((i) => !i.extra).centavos += passo;
	});
	return 0;
}

/**
 * Itens da nota: os débitos, com os créditos do mesmo box abatidos como desconto, na proporção do valor (a nota não
 * aceita item negativo). A soma dos totais é a cobrança da nota.
 */
function itensDaNota(linhas) {
	const saida = [];
	for (const l of linhas) {
		const debitos = l.itens.filter((i) => i.valor > 0).map((i) => ({ servico: i.servico, cfop: i.cfop || '', box: l.box, valor: cent(i.valor), desconto: 0 }));
		const credito = -soma(l.itens.filter((i) => i.valor < 0), (i) => cent(i.valor));
		if (credito > 0) {
			const bruto = soma(debitos, (i) => i.valor);
			let falta = credito;
			debitos.forEach((i) => { i.desconto = Math.min(i.valor, Math.floor(credito * i.valor / bruto)); falta -= i.desconto; });
			for (const i of debitos) { const a = Math.min(falta, i.valor - i.desconto); i.desconto += a; falta -= a; }
		}
		saida.push(...debitos);
	}
	return saida.map((i) => ({ ...i, valor: reais(i.valor), desconto: reais(i.desconto), total: reais(i.valor - i.desconto) }));
}

/**
 * Notas do definitivo, na ordem do desktop: locações (as que agrupam, uma nota por locação; as outras, uma por box) e
 * depois os proprietários (uma por linha).
 */
function montarNotas(linhas) {
	const porNome = (a, b) => String(a.box_nome).localeCompare(String(b.box_nome), 'pt-BR');
	const grupos = [];
	const locacoes = [...new Set(linhas.filter((l) => l.locacao > 0).map((l) => l.locacao))].sort((a, b) => a - b);
	for (const codigo of locacoes) {
		const dela = linhas.filter((l) => l.locacao === codigo).sort(porNome);
		if (dela[0].agrupar) grupos.push(dela);
		else dela.forEach((l) => grupos.push([l]));
	}
	linhas.filter((l) => !(l.locacao > 0)).sort((a, b) => a.socio - b.socio || porNome(a, b)).forEach((l) => grupos.push([l]));
	return grupos.map((g) => {
		const itens = itensDaNota(g);
		return {
			linhas: g, boxes: g.map((l) => l.box), box_nomes: g.map((l) => l.box_nome), locacao: g[0].locacao, locatario: g[0].locatario, socio: g[0].socio, cliente: g[0].cliente,
			quota: g[0].quota, agrupada: !!(g[0].locacao && g[0].agrupar), calculado: reais(soma(g, (l) => cent(l.calculado))), extra: reais(soma(g, (l) => cent(l.extra))),
			itens, bruto: reais(soma(itens, (i) => cent(i.valor))), desconto: reais(soma(itens, (i) => cent(i.desconto))), total: reais(soma(itens, (i) => cent(i.total))),
		};
	});
}

/**
 * ISS, INSS e IRRF da nota, como o desktop: só com a transação tributada; IRRF só de empresa do regime normal para pessoa
 * jurídica. O IRRF é retido (sai do total da nota e do título); PIS, COFINS e CSLL ficam zerados.
 */
function impostosDaNota(total, { tributa, regime, pessoa, iss = 0, inss = 0, irrf = 0 }) {
	const perc = (p) => reais(cent(total * (Number(p) || 0) / 100));
	const r = { iss: 0, inss: 0, irrf: 0 };
	if (tributa) {
		r.iss = perc(iss);
		r.inss = perc(inss);
		if (regime === 'N' && pessoa === 'J') r.irrf = perc(irrf);
	}
	return { ...r, total_nf: reais(cent(total) - cent(r.irrf)) };
}

/** Assinatura das linhas: prévia gravada e cálculo de agora são iguais quando as assinaturas são. */
function assinatura(linhas) {
	return linhas.map((l) => [l.box, l.locacao, l.locatario, l.socio, l.cliente, cent(l.calculado), cent(l.extra)].join('|')).sort().join(';');
}

module.exports = { calcularPrevia, montarNotas, itensDaNota, impostosDaNota, assinatura, cent, reais };
