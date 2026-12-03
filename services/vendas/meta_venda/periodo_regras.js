const dr = require('./dashboard_regras');
const rq = require('../ranqueamento_vendas/regras');

/*
 * Metas e realizado num período do calendário (mês do Dashboard de vendedores), com o mesmo cálculo do Dashboard de
 * metas. Funções puras:
 *   - a meta de cada vendedor é distribuída pelos dias úteis (segunda a sexta) do período da meta; o mês recebe a parte
 *     dos dias úteis que caem nele (meta de 15/11 a 14/12 divide-se entre novembro e dezembro; meta de mês cheio não muda)
 *   - o realizado de cada meta segue as regras dela (transações, devoluções, impostos, frete) e só conta os vendedores
 *     que têm meta nela, dentro do período da meta
 * metas: [{ codigo, descricao, ini, fim, calc, valores: Map(vendedor → valor), vendas: [linhas], devolucoes: [linhas] }],
 * com as linhas de dashboard.somar ({ vendedor, filial, dia, bruto, desconto, frete, impostos, notas }).
 */

const { r2, diaUtil } = dr;
const p2 = (x) => String(x).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const maior = (a, b) => (a > b ? a : b);
const menor = (a, b) => (a < b ? a : b);

/** Primeiro e último dia do mês (mes 1–12). */
function limitesMes(ano, mes) {
	return { ini: `${ano}-${p2(mes)}-01`, fim: iso(new Date(ano, mes, 0)) };
}

/** Dias corridos entre duas datas AAAA-MM-DD, contando as duas. */
function diasCorridos(de, ate) {
	if (ate < de) return 0;
	const [a1, m1, d1] = de.split('-').map(Number);
	const [a2, m2, d2] = ate.split('-').map(Number);
	return Math.round((Date.UTC(a2, m2 - 1, d2) - Date.UTC(a1, m1 - 1, d1)) / 86400000) + 1;
}

/**
 * Parte da meta (valor) que cabe no intervalo [de, ate], pelos dias úteis do período da meta. Meta só com sábados e
 * domingos (nenhum dia útil) divide-se pelos dias corridos.
 */
function parteDaMeta(valor, meta, de, ate) {
	const ini = maior(meta.ini, de);
	const fim = menor(meta.fim, ate);
	if (fim < ini || !(valor > 0)) return 0;
	const uteis = rq.diasUteis(meta.ini, meta.fim);
	if (uteis > 0) return (valor * rq.diasUteis(ini, fim)) / uteis;
	const corridos = diasCorridos(meta.ini, meta.fim);
	return corridos ? (valor * diasCorridos(ini, fim)) / corridos : 0;
}

/** Meta do dia (valor de um dia útil do período da meta; zero fora dele ou em sábado e domingo). */
function metaDoDia(valor, meta, dia) {
	if (dia < meta.ini || dia > meta.fim || !(valor > 0)) return 0;
	const uteis = rq.diasUteis(meta.ini, meta.fim);
	if (uteis > 0) return diaUtil(dia) ? valor / uteis : 0;
	const corridos = diasCorridos(meta.ini, meta.fim);
	return corridos ? valor / corridos : 0;
}

/** Realizado de uma meta por vendedor e dia: Map(vendedor → Map(dia → valor)), só de quem tem meta nela. */
function realizadoDaMeta(meta) {
	const porVendedor = new Map();
	const somar = (linhas, sinal) => {
		for (const l of linhas || []) {
			const v = Number(l.vendedor) || 0;
			if (!meta.valores.has(v) || l.dia < meta.ini || l.dia > meta.fim) continue;
			const valor = dr.valorConsiderado(l, meta.calc) * sinal;
			if (!porVendedor.has(v)) porVendedor.set(v, new Map());
			const dias = porVendedor.get(v);
			dias.set(l.dia, (dias.get(l.dia) || 0) + valor);
		}
	};
	somar(meta.vendas, 1);
	if (meta.calc.devolucoes) somar(meta.devolucoes, -1);
	return porVendedor;
}

/**
 * Monta o período: meses do ano (meta e realizado de cada mês), o mês escolhido (resumo como o do Dashboard de metas,
 * por vendedor e o acumulado dia a dia) e as metas que entram no mês.
 */
function montar({ ano, mes, metas = [], hoje = new Date() }) {
	const h = iso(hoje);
	const meses = Array.from({ length: 12 }, (_, i) => ({ mes: `${ano}-${p2(i + 1)}`, meta: 0, realizado: 0 }));
	const limites = Array.from({ length: 12 }, (_, i) => limitesMes(ano, i + 1));
	const { ini: mIni, fim: mFim } = limites[mes - 1];
	const porVendedor = new Map(); // vendedor → { meta, realizado, esperado }
	const metaDia = new Map();
	const realizadoDia = new Map();
	const metasDoMes = [];
	const item = (v) => { if (!porVendedor.has(v)) porVendedor.set(v, { meta: 0, realizado: 0, esperado: 0 }); return porVendedor.get(v); };

	for (const m of metas) {
		const realizado = realizadoDaMeta(m);
		let noMes = 0;
		for (const [v, valor] of m.valores) {
			limites.forEach((l, i) => { meses[i].meta += parteDaMeta(valor, m, l.ini, l.fim); });
			const metaMes = parteDaMeta(valor, m, mIni, mFim);
			if (metaMes > 0) {
				noMes += metaMes;
				const it = item(v);
				it.meta += metaMes;
				it.esperado += parteDaMeta(valor, m, mIni, menor(mFim, h));
				for (const dia of dr.dias(maior(m.ini, mIni), menor(m.fim, mFim))) metaDia.set(dia, (metaDia.get(dia) || 0) + metaDoDia(valor, m, dia));
			}
			for (const [dia, valorDia] of realizado.get(v) || []) {
				if (dia > h) continue;
				const i = Number(dia.slice(5, 7)) - 1;
				if (dia.slice(0, 4) === String(ano)) meses[i].realizado += valorDia;
				if (dia >= mIni && dia <= mFim) {
					item(v).realizado += valorDia;
					realizadoDia.set(dia, (realizadoDia.get(dia) || 0) + valorDia);
				}
			}
		}
		if (noMes > 0) metasDoMes.push({ codigo: m.codigo, descricao: m.descricao, inicio: m.ini, fim: m.fim, meta_no_mes: r2(noMes) });
	}

	const cal = dr.calendario(mIni, mFim, hoje);
	const resumir = (x) => ({ ...dr.resumo(x.meta, x.realizado, cal), esperado: r2(x.esperado) });
	const total = [...porVendedor.values()].reduce((s, x) => ({ meta: s.meta + x.meta, realizado: s.realizado + x.realizado, esperado: s.esperado + x.esperado }), { meta: 0, realizado: 0, esperado: 0 });
	let metaAcumulada = 0;
	let realizadoAcumulado = 0;
	const dias = dr.dias(mIni, mFim).map((dia) => {
		metaAcumulada += metaDia.get(dia) || 0;
		if (dia > h) return { dia, util: diaUtil(dia), meta_acumulada: r2(metaAcumulada), realizado_acumulado: null };
		realizadoAcumulado += realizadoDia.get(dia) || 0;
		return { dia, util: diaUtil(dia), meta_acumulada: r2(metaAcumulada), realizado_acumulado: r2(realizadoAcumulado) };
	});
	return {
		ano, mes, calendario: cal,
		meses: meses.map((x) => ({ mes: x.mes, meta: r2(x.meta), realizado: r2(x.realizado) })),
		resumo: resumir(total),
		vendedores: [...porVendedor.entries()].map(([codigo, x]) => ({ codigo, ...resumir(x) })),
		dias,
		metas: metasDoMes,
	};
}

module.exports = { limitesMes, diasCorridos, parteDaMeta, metaDoDia, realizadoDaMeta, montar };
