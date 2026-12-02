const regras = require('./regras');
const rq = require('../ranqueamento_vendas/regras');

/*
 * Regras puras do Dashboard de metas (TFRM_DashboardMetasVendas do desktop, permissão 393.06): filtros com a trava
 * da 033.17, o valor considerado pelas opções da meta, o calendário em dias úteis, o resumo (atingido, esperado até
 * hoje, projeção, necessário por dia) e a montagem por vendedor, por departamento e da série diária.
 *
 * Correções em relação ao desktop (docs/metas/dashboard_metas.md, D1 a D14):
 *   - devoluções descontadas também na meta sem transações (o desktop só via devolução de transação da lista);
 *   - "Fretes" soma o frete cobrado (estava fora do total dos itens; o desktop o subtraía, e só junto com impostos);
 *   - "Impostos" desconta os impostos que estão dentro do preço: ICMS, FCP, PIS, COFINS e, nos serviços, ISS
 *     (o desktop só o ICMS; IPI e ST são cobrados por fora do preço e não entram no valor vendido);
 *   - serviços entram; item sem linha de impostos não some; item cancelado não conta;
 *   - sem transações na meta, só as de venda (o desktop contava remessas, transferências e devoluções de compra);
 *   - vendedor sem venda aparece com 0%; a meta do vendedor aparece uma vez (o desktop repetia por empresa);
 *   - meta por departamento; série de todos os vendedores; meta do dia em dias úteis.
 */

const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;
const n = (v) => Number(v) || 0;
const p2 = (x) => String(x).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const dataLocal = (s) => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
const diaUtil = (s) => { const d = dataLocal(s).getDay(); return d !== 0 && d !== 6; };

// Transações de devolução de venda (notas de entrada): as mesmas do Ranqueamento de vendas
const TIPOS_DEVOLUCAO = ['D', 'P'];

/**
 * Filtros com a trava da 033.17 (Ver faturamentos de outros compradores/vendedores): sem ela só o próprio vendedor.
 * Meta de uma empresa fixa a empresa. serie = 'vendedor:7' | 'departamento:3' | '' (padrão).
 */
function normalizarFiltros(q = {}, { filialMeta = 0, restrito = false, usuario = 0 } = {}) {
	const empresa = filialMeta || regras.inteiro(q.empresa);
	const vendedor = restrito ? Number(usuario) || 0 : regras.inteiro(q.vendedor);
	let serie = { tipo: '', codigo: 0 };
	const m = String(q.serie || '').match(/^(vendedor|departamento):(\d+)$/);
	if (m) serie = { tipo: m[1], codigo: Number(m[2]) };
	if (restrito) serie = { tipo: 'vendedor', codigo: vendedor };
	else if (vendedor && serie.tipo !== 'vendedor') serie = { tipo: 'vendedor', codigo: vendedor };
	return { empresa, vendedor, serie, restrito: Boolean(restrito) };
}

/** Opções de cálculo da meta (colunas de metas). */
const calculo = (m) => ({ impostos: m.CONSIDERAR_IMPOSTOS !== 'N', devolucoes: m.CONSIDERAR_DEVOLUCOES !== 'N', fretes: m.CONSIDERAR_FRETES === 'S' });

/**
 * Como as transações da meta valem: com transações de saída na lista, só elas contam como venda (senão, as de venda,
 * tipo V); com transações de devolução de venda na lista, só elas descontam (senão, todas as devoluções de venda).
 * lista = [{ ent_sai, tipo }] (transações gravadas na meta).
 */
function criterioTransacoes(lista = []) {
	return {
		vendas_por_lista: lista.some((t) => t.ent_sai === 'S'),
		devolucoes_por_lista: lista.some((t) => t.ent_sai === 'E' && TIPOS_DEVOLUCAO.includes(t.tipo)),
		qtd: lista.length,
	};
}

/** Valor que conta para a meta: bruto − desconto (+ frete) (− impostos dentro do preço). */
function valorConsiderado(a, calc) {
	return r2(n(a.bruto) - n(a.desconto) + (calc.fretes ? n(a.frete) : 0) - (calc.impostos ? n(a.impostos) : 0));
}

/**
 * Calendário da meta em dias úteis (segunda a sexta), como o Ranqueamento: decorridos inclui hoje; para_vender são
 * os dias úteis que ainda restam, contando hoje.
 */
function calendario(ini, fim, hoje = new Date()) {
	const h = iso(hoje);
	const total = rq.diasUteis(ini, fim);
	const futuro = h < ini;
	const encerrado = h > fim;
	const decorridos = futuro ? 0 : rq.diasUteis(ini, encerrado ? fim : h);
	const hojeConta = !futuro && !encerrado && diaUtil(h);
	return {
		hoje: h, inicio: ini, fim, dias_uteis: total, decorridos, para_vender: encerrado ? 0 : total - decorridos + (hojeConta ? 1 : 0),
		fracao: rq.fracaoDecorrida(ini, fim, hoje), situacao: futuro ? 'F' : encerrado ? 'E' : 'A',
	};
}

/** Resumo de uma meta: percentual, falta, esperado até hoje, projeção para o fim, necessário por dia útil e situação. */
function resumo(meta, realizado, cal) {
	meta = r2(meta);
	realizado = r2(realizado);
	const falta = r2(Math.max(meta - realizado, 0));
	const projecao = cal.situacao === 'E' ? realizado : cal.decorridos > 0 && cal.dias_uteis > 0 ? r2((realizado * cal.dias_uteis) / cal.decorridos) : null;
	let situacao;
	if (!(meta > 0)) situacao = 'sem_meta';
	else if (realizado >= meta) situacao = 'atingida';
	else if (cal.situacao === 'E') situacao = 'nao_atingida';
	else if (cal.situacao === 'F') situacao = 'futura';
	else situacao = projecao !== null && projecao >= meta ? 'no_ritmo' : 'abaixo';
	return {
		meta, realizado, falta, percentual: meta > 0 ? r2((realizado / meta) * 100) : null,
		esperado: r2(meta * cal.fracao), projecao,
		necessario_dia: falta > 0 && cal.para_vender > 0 ? r2(falta / cal.para_vender) : null,
		situacao,
	};
}

const vazio = () => ({ bruto: 0, desconto: 0, frete: 0, impostos: 0, notas: 0 });
function somar(alvo, l) {
	alvo.bruto += n(l.bruto); alvo.desconto += n(l.desconto); alvo.frete += n(l.frete); alvo.impostos += n(l.impostos); alvo.notas += n(l.notas);
	return alvo;
}
const arredondar = (a) => ({ bruto: r2(a.bruto), desconto: r2(a.desconto), frete: r2(a.frete), impostos: r2(a.impostos), notas: a.notas });

/** Dias de ini a fim (AAAA-MM-DD). */
function dias(ini, fim) {
	const lista = [];
	for (let d = dataLocal(ini); iso(d) <= fim; d.setDate(d.getDate() + 1)) lista.push(iso(d));
	return lista;
}

/**
 * Monta o dashboard. vendas/devolucoes: [{ vendedor, filial, dia, bruto, desconto, frete, impostos, notas }] (por
 * vendedor, empresa e dia); metasVendedor/metasDepartamento: Map(codigo → valor); pessoas: Map(vendedor → { nome,
 * apelido, departamento, departamento_nome, cor }); departamentos: Map(codigo → { nome, cor }); f: normalizarFiltros.
 */
function montar({ vendas = [], devolucoes = [], calc, metasVendedor = new Map(), metasDepartamento = new Map(), pessoas = new Map(), departamentos = new Map(), cal, f }) {
	const porVendedor = new Map();
	const linhaDe = (v) => {
		if (!porVendedor.has(v)) porVendedor.set(v, { vendas: vazio(), devolucoes: vazio(), empresas: new Map() });
		return porVendedor.get(v);
	};
	const valorDev = (l) => (calc.devolucoes ? valorConsiderado(l, calc) : 0);
	for (const l of vendas) {
		const x = linhaDe(Number(l.vendedor));
		somar(x.vendas, l);
		x.empresas.set(Number(l.filial), r2((x.empresas.get(Number(l.filial)) || 0) + valorConsiderado(l, calc)));
	}
	for (const l of devolucoes) {
		const x = linhaDe(Number(l.vendedor));
		somar(x.devolucoes, l);
		x.empresas.set(Number(l.filial), r2((x.empresas.get(Number(l.filial)) || 0) - valorDev(l)));
	}
	// Vendedores com meta aparecem mesmo sem venda; com a trava da 033.17 (ou o filtro), só o vendedor escolhido
	for (const v of metasVendedor.keys()) if (!f.vendedor || v === f.vendedor) linhaDe(v);

	const pessoa = (v) => pessoas.get(v) || { nome: v ? `Vendedor ${v}` : 'Sem vendedor', apelido: '', departamento: 0, departamento_nome: '', cor: '' };
	const vendedores = [...porVendedor.entries()].map(([codigo, x]) => {
		const p = pessoa(codigo);
		const valorVendas = valorConsiderado(x.vendas, calc);
		const valorDevolucoes = valorConsiderado(x.devolucoes, calc);
		const realizado = r2(valorVendas - (calc.devolucoes ? valorDevolucoes : 0));
		return {
			codigo, nome: p.nome, apelido: p.apelido, departamento: Number(p.departamento) || 0, departamento_nome: p.departamento_nome, cor: p.cor,
			sem_meta: !metasVendedor.has(codigo),
			vendas: { ...arredondar(x.vendas), valor: valorVendas }, devolucoes: { ...arredondar(x.devolucoes), valor: valorDevolucoes },
			empresas: [...x.empresas.entries()].sort((a, b) => a[0] - b[0]).map(([filial, valor]) => ({ filial, realizado: valor })),
			...resumo(metasVendedor.get(codigo) || 0, realizado, cal),
		};
	});
	const ordem = (a, b) => Number(a.sem_meta) - Number(b.sem_meta) || n(b.percentual) - n(a.percentual) || b.realizado - a.realizado || String(a.nome).localeCompare(String(b.nome), 'pt-BR');
	vendedores.sort(ordem);

	// Departamentos: o realizado é a soma dos vendedores do departamento (com ou sem meta individual)
	let deps = [];
	if (!f.restrito) {
		const porDep = new Map();
		for (const v of vendedores) {
			const d = porDep.get(v.departamento) || { realizado: 0, vendedores: 0 };
			d.realizado += v.realizado;
			d.vendedores += 1;
			porDep.set(v.departamento, d);
		}
		for (const d of metasDepartamento.keys()) if (!porDep.has(d)) porDep.set(d, { realizado: 0, vendedores: 0 });
		deps = [...porDep.entries()].map(([codigo, d]) => {
			const info = departamentos.get(codigo) || {};
			return {
				codigo, nome: info.nome || (codigo ? `Departamento ${codigo}` : 'Sem departamento'), cor: info.cor || '', vendedores: d.vendedores,
				sem_meta: !metasDepartamento.has(codigo), ...resumo(metasDepartamento.get(codigo) || 0, d.realizado, cal),
			};
		}).sort(ordem);
	}

	const total = (lista) => {
		const comMeta = lista.filter((x) => !x.sem_meta);
		return comMeta.length ? resumo(comMeta.reduce((s, x) => s + x.meta, 0), comMeta.reduce((s, x) => s + x.realizado, 0), cal) : null;
	};
	const geral = vendedores.reduce((a, v) => {
		somar(a.vendas, v.vendas);
		somar(a.devolucoes, v.devolucoes);
		a.realizado += v.realizado;
		return a;
	}, { vendas: vazio(), devolucoes: vazio(), realizado: 0 });

	return {
		vendedores, departamentos: deps,
		totais: {
			vendedores: total(vendedores), departamentos: f.restrito ? null : total(deps),
			geral: { vendas: { ...arredondar(geral.vendas), valor: valorConsiderado(geral.vendas, calc) }, devolucoes: { ...arredondar(geral.devolucoes), valor: valorConsiderado(geral.devolucoes, calc) }, realizado: r2(geral.realizado) },
		},
		serie: serie({ vendas, devolucoes, calc, vendedores, departamentos: deps, metasVendedor, metasDepartamento, cal, f }),
	};
}

/**
 * Série diária (faturamento acumulado × meta acumulada em dias úteis) de quem foi escolhido: um vendedor, um
 * departamento ou, sem escolha, todos os vendedores com meta (ou, na meta só por departamentos, os departamentos).
 * Dias depois de hoje ficam sem realizado.
 */
function serie({ vendas, devolucoes, calc, vendedores, departamentos: deps, metasVendedor, metasDepartamento, cal, f }) {
	let alvo;
	let meta;
	let titulo;
	const doDepartamento = (d) => new Set(vendedores.filter((v) => v.departamento === d).map((v) => v.codigo));
	if (f.serie.tipo === 'vendedor' && f.serie.codigo) {
		alvo = new Set([f.serie.codigo]);
		meta = metasVendedor.get(f.serie.codigo) || 0;
		const v = vendedores.find((x) => x.codigo === f.serie.codigo);
		titulo = v ? v.apelido || v.nome : `Vendedor ${f.serie.codigo}`;
	} else if (f.serie.tipo === 'departamento' && f.serie.codigo && !f.restrito) {
		alvo = doDepartamento(f.serie.codigo);
		meta = metasDepartamento.get(f.serie.codigo) || 0;
		const d = deps.find((x) => x.codigo === f.serie.codigo);
		titulo = d ? d.nome : `Departamento ${f.serie.codigo}`;
	} else if (metasVendedor.size) {
		alvo = new Set(vendedores.filter((v) => !v.sem_meta).map((v) => v.codigo));
		meta = vendedores.filter((v) => !v.sem_meta).reduce((s, v) => s + v.meta, 0);
		titulo = 'Vendedores com meta';
	} else {
		const comMeta = deps.filter((d) => !d.sem_meta);
		alvo = new Set(comMeta.flatMap((d) => [...doDepartamento(d.codigo)]));
		meta = comMeta.reduce((s, d) => s + d.meta, 0);
		titulo = 'Departamentos com meta';
	}
	const porDia = new Map();
	for (const l of vendas) if (alvo.has(Number(l.vendedor))) porDia.set(l.dia, (porDia.get(l.dia) || 0) + valorConsiderado(l, calc));
	if (calc.devolucoes) for (const l of devolucoes) if (alvo.has(Number(l.vendedor))) porDia.set(l.dia, (porDia.get(l.dia) || 0) - valorConsiderado(l, calc));
	let acumulado = 0;
	const pontos = dias(cal.inicio, cal.fim).map((dia) => {
		const util = diaUtil(dia);
		const uteis = rq.diasUteis(cal.inicio, dia);
		const metaAcumulada = cal.dias_uteis ? r2((meta * uteis) / cal.dias_uteis) : r2(meta);
		if (dia > cal.hoje) return { dia, util, meta_acumulada: metaAcumulada, realizado_dia: null, realizado_acumulado: null };
		const doDia = r2(porDia.get(dia) || 0);
		acumulado = r2(acumulado + doDia);
		return { dia, util, meta_acumulada: metaAcumulada, realizado_dia: doDia, realizado_acumulado: acumulado };
	});
	return { tipo: f.serie.tipo || (metasVendedor.size ? 'vendedores' : 'departamentos'), codigo: f.serie.codigo || 0, titulo, meta: r2(meta), pontos };
}

module.exports = { TIPOS_DEVOLUCAO, normalizarFiltros, calculo, criterioTransacoes, valorConsiderado, calendario, resumo, montar, serie, dias, diaUtil, r2 };
