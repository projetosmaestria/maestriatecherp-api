const regras = require('./regras');

/*
 * Regras puras do Ranqueamento de Vendas em Tempo Real (SAX desktop: VENDAS/forms_consulta/
 * u_dashboardRanqueVendasTempoReal.pas, permissão 394). Reaproveita as regras do Ranqueamento de Vendas (filtros com as
 * travas da 394, parâmetros, dias úteis, ranking) e acrescenta o que é só desta tela: o período automático (hoje, a
 * semana ou o mês/a meta), a meta e o mínimo proporcionais ao período, as médias por dia útil, a estimativa para o fim
 * do período e o agrupamento por departamento.
 *
 * Correções em relação ao desktop:
 *   - meta do período: proporcional aos dias úteis do período que caem dentro de cada meta (o desktop dividia a meta
 *     pelos dias úteis do próprio dia/semana e mostrava a meta inteira na visão diária);
 *   - mínimo do dia/semana/mês: dias úteis já decorridos do período × mínimo de um dia útil (o desktop calculava o
 *     mínimo da semana pelo dia da semana da data inicial, um domingo, e ficava zero; e dividia o mínimo fixo pelo
 *     divisor duas vezes);
 *   - metas de uma empresa valem com "Todas" as empresas escolhida (o desktop procurava a meta da empresa 0 e não achava);
 *   - clientes e pedidos saem de uma consulta agrupada (o desktop fazia três consultas por vendedor).
 */

const r2 = regras.r2;
const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataLocal = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
const menor = (a, b) => (a < b ? a : b);
const maior = (a, b) => (a > b ? a : b);

/** Períodos da tela (as abas Diário, Semanal e Mensal do desktop). */
const PERIODOS = { dia: 'Hoje', semana: 'Esta semana', mes: 'Este mês' };
/** Agrupamentos (as abas "Depto/..." do desktop viram uma opção sobre o mesmo período). */
const AGRUPAMENTOS = { vendedor: 'Vendedores', departamento: 'Departamentos' };

/**
 * De/até do período, como o desktop: hoje; a semana de domingo a sábado; o mês corrente ou, com uma meta escolhida, o
 * período da meta. meta = { de, ate } | null.
 */
function periodo(qual, hoje = new Date(), meta = null) {
	const h = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
	if (qual === 'dia') return { de: iso(h), ate: iso(h) };
	if (qual === 'semana') {
		const domingo = new Date(h); domingo.setDate(h.getDate() - h.getDay());
		const sabado = new Date(domingo); sabado.setDate(domingo.getDate() + 6);
		return { de: iso(domingo), ate: iso(sabado) };
	}
	if (meta && meta.de && meta.ate) return { de: meta.de, ate: meta.ate };
	return { de: iso(new Date(h.getFullYear(), h.getMonth(), 1)), ate: iso(new Date(h.getFullYear(), h.getMonth() + 1, 0)) };
}

/**
 * Filtros desta tela: os do Ranqueamento de Vendas (travas da 394.02 e .03) com o período automático no lugar das
 * datas (aqui não se escolhe período: para outro período, o Ranqueamento de Vendas, com a 394.05).
 */
function normalizarFiltros(q = {}, { pode, usuario }, hoje = new Date()) {
	const base = regras.normalizarFiltros({ ...q, de: '', ate: '', visao: 'vendedor' }, { pode: { ...pode, periodo: false }, usuario }, hoje);
	return {
		...base,
		periodo: PERIODOS[q.periodo] ? q.periodo : 'dia',
		agrupar: AGRUPAMENTOS[q.agrupar] ? q.agrupar : 'vendedor',
		meta: Number(q.meta) || 0,
	};
}

/** Dias úteis de `de` a `ate` (0 quando ate < de). */
const diasUteis = (de, ate) => (ate < de ? 0 : regras.diasUteis(de, ate));

/** Calendário do período: dias úteis no total, já decorridos (até hoje, inclusive) e os que restam. */
function calendario(de, ate, hoje = new Date()) {
	const h = iso(hoje);
	const total = diasUteis(de, ate);
	const decorridos = diasUteis(de, menor(ate, h));
	return { de, ate, hoje: h, dias_uteis: total, decorridos, restantes: Math.max(total - decorridos, 0) };
}

/**
 * Meta e mínimo esperado de cada vendedor no período, pelas metas (Metas de Vendas): cada meta entra com a parte dos
 * dias úteis dela que cai no período (meta do período) e com a parte que cai no período até hoje (mínimo esperado).
 * metas: [{ vendedor, valor, de, ate }] (valor já dividido pelo divisor). Devolve Map(vendedor → { meta, minimo }).
 */
function metasDoPeriodo(metas, de, ate, hoje = new Date()) {
	const h = iso(hoje);
	const saida = new Map();
	for (const m of metas) {
		const total = diasUteis(m.de, m.ate);
		if (!total) continue;
		const ini = maior(de, m.de);
		const fim = menor(ate, m.ate);
		if (ini > fim) continue;
		const noPeriodo = diasUteis(ini, fim);
		const ateHoje = diasUteis(ini, menor(fim, h));
		const v = Number(m.vendedor);
		const atual = saida.get(v) || { meta: 0, minimo: 0 };
		atual.meta += (Number(m.valor) || 0) * (noPeriodo / total);
		atual.minimo += (Number(m.valor) || 0) * (ateHoje / total);
		saida.set(v, atual);
	}
	for (const [v, x] of saida) saida.set(v, { meta: r2(x.meta), minimo: r2(x.minimo) });
	return saida;
}

/**
 * Mínimo fixo (Parâmetros de Ranque de Vendas: valor do mês) proporcional ao período até hoje: o mínimo de um dia
 * útil (valor ÷ dias úteis do mês do início do período) × dias úteis já decorridos do período.
 */
function minimoFixoDoPeriodo(valorMes, de, ate, hoje = new Date()) {
	if (!(valorMes > 0)) return 0;
	const d = dataLocal(de);
	const diasMes = diasUteis(iso(new Date(d.getFullYear(), d.getMonth(), 1)), iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)));
	if (!diasMes) return 0;
	return r2((valorMes / diasMes) * calendario(de, ate, hoje).decorridos);
}

/**
 * Completa as linhas do ranking (regras.montarRanking) com o que o desktop mostrava: meta do período, média por dia útil
 * decorrido, estimativa para o fim do período, pedidos (quantidade e média por dia) e clientes ativos da carteira.
 * extras: { metas: Map(vendedor → { meta }), pedidos: Map(vendedor → { quantidade, total }), clientes: Map(vendedor → n) }.
 */
function completar(linhas, cal, { metas = new Map(), pedidos = new Map(), clientes = new Map() } = {}) {
	const dias = Math.max(cal.decorridos, 1);
	return linhas.map((l) => {
		const meta = metas.has(l.chave) ? metas.get(l.chave).meta : 0;
		const ped = pedidos.get(l.chave) || { quantidade: 0, total: 0 };
		const mediaDia = r2(l.liquido / dias);
		return {
			...l,
			meta: r2(meta), percentual_meta: meta > 0 ? r2((l.liquido / meta) * 100) : null,
			media_dia: mediaDia, estimado: r2(mediaDia * cal.dias_uteis),
			pedidos: Number(ped.quantidade) || 0, pedidos_valor: r2(ped.total), media_pedidos_dia: r2((Number(ped.total) || 0) / dias),
			clientes: Number(clientes.get(l.chave)) || 0,
		};
	});
}

/**
 * Agrupa as linhas por departamento (as abas "Depto/..." do desktop): departamentos do maior total para o menor, cada
 * um com os vendedores na ordem do ranking, a posição dentro do departamento e o acumulado.
 */
function agruparPorDepartamento(linhas) {
	const grupos = new Map();
	for (const l of linhas) {
		const chave = Number(l.departamento) || 0;
		if (!grupos.has(chave)) grupos.set(chave, { chave, nome: l.departamento_nome || 'Sem departamento', cor: l.cor || '', liquido: 0, meta: 0, abaixo_minimo: 0, vendedores: [] });
		const g = grupos.get(chave);
		g.liquido += Number(l.liquido) || 0;
		g.meta += Number(l.meta) || 0;
		if (l.abaixo_minimo) g.abaixo_minimo += 1;
		g.vendedores.push(l);
	}
	const lista = [...grupos.values()].sort((a, b) => b.liquido - a.liquido || a.nome.localeCompare(b.nome, 'pt-BR'));
	return lista.map((g, i) => {
		let acumulado = 0;
		return {
			...g, posicao: i + 1, liquido: r2(g.liquido), meta: r2(g.meta),
			vendedores: g.vendedores.map((v, j) => { acumulado += Number(v.liquido) || 0; return { ...v, posicao_departamento: j + 1, acumulado: r2(acumulado) }; }),
		};
	});
}

/** Totais desta tela (os do ranking mais meta, pedidos e clientes). */
function totais(linhas) {
	const soma = (k) => r2(linhas.reduce((s, l) => s + (Number(l[k]) || 0), 0));
	return { ...regras.totais(linhas), meta: soma('meta'), estimado: soma('estimado'), pedidos: linhas.reduce((s, l) => s + (Number(l.pedidos) || 0), 0), pedidos_valor: soma('pedidos_valor') };
}

/** Sem "Visualizar valores financeiros" (394.04): só posição, nomes, quantidades e se ficou abaixo do mínimo. */
const VALORES = ['bruto', 'desconto', 'devolucao', 'liquido', 'minimo', 'meta', 'percentual_meta', 'media_dia', 'estimado', 'pedidos_valor', 'media_pedidos_dia', 'acumulado'];
function semValores(linhas) {
	return linhas.map((l) => Object.fromEntries(Object.entries(l).filter(([k]) => !VALORES.includes(k))));
}
function departamentosSemValores(grupos) {
	return grupos.map((g) => ({ ...Object.fromEntries(Object.entries(g).filter(([k]) => !['liquido', 'meta'].includes(k))), vendedores: semValores(g.vendedores) }));
}

module.exports = {
	PERIODOS, AGRUPAMENTOS, periodo, normalizarFiltros, calendario, metasDoPeriodo, minimoFixoDoPeriodo, completar,
	agruparPorDepartamento, totais, semValores, departamentosSemValores, iso,
};
