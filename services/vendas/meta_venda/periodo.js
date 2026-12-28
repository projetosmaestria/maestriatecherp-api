const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const dr = require('./dashboard_regras');
const pr = require('./periodo_regras');
const dashboard = require('./dashboard');

/*
 * Metas no Dashboard de vendedores (GET /meta_venda/periodo): meta e realizado do mês e de cada mês do ano, com o
 * mesmo cálculo do Dashboard de metas (regras de cada meta; meta distribuída pelos dias úteis do período dela).
 * Só leitura. ctx: { filiais, filiaisMeta, empresaLiberada(codigo), usuario, vendedorRestrito, departamentoRestrito }.
 *   vendedorRestrito      sem 017.83, 017.13 ou 001.18: só o próprio vendedor
 *   departamentoRestrito  sem 017.83: só os vendedores do departamento do usuário (quando ele tem um)
 */

const POR_VEZ = 4; // metas consultadas ao mesmo tempo

const lista = (v) => String(v ?? '').split(',').map((x) => x.trim()).filter((x) => x !== '');

/**
 * Vendedores que o usuário pode ver entre os pedidos, com as travas de permissão (também usado pelo painel de vendedores).
 * vendedores: null = todos; [] = nenhum. "-1" nos pedidos = nenhum.
 */
async function vendedoresVisiveis(pedidos, departamentoPedido, ctx = {}) {
	if (ctx.vendedorRestrito) return { vendedores: [Number(ctx.usuario) || 0], departamento: 0 };
	let vendedores = pedidos.length ? (pedidos.map(String).includes('-1') ? [] : [...new Set(pedidos.map(regras.inteiro).filter(Boolean))]) : null;
	let departamento = departamentoPedido;
	if (ctx.departamentoRestrito) {
		const [linha] = await b.consultar(`SELECT IFNULL(DEPARTAMENTO_ID, 0) AS d FROM ${b.PUB()}.cad_vend WHERE CODIGO = :u`, { u: Number(ctx.usuario) || 0 });
		const proprio = linha ? Number(linha.d) || 0 : 0;
		if (proprio) departamento = proprio;
	}
	if (departamento) {
		const doDepartamento = (await b.consultar(`SELECT CODIGO AS c FROM ${b.PUB()}.cad_vend WHERE IFNULL(DEPARTAMENTO_ID, 0) = :d`, { d: departamento })).map((l) => Number(l.c));
		vendedores = vendedores === null ? doDepartamento : vendedores.filter((v) => doDepartamento.includes(v));
	}
	return { vendedores, departamento };
}

/** Filtros da tela com as travas de permissão. vendedores: null = todos; [] = nenhum. */
async function filtros(q = {}, ctx = {}, hoje = new Date()) {
	const anoQ = regras.inteiro(q.ano);
	const mesQ = regras.inteiro(q.mes);
	const ano = anoQ >= 2000 && anoQ <= 2100 ? anoQ : hoje.getFullYear();
	const mes = mesQ >= 1 && mesQ <= 12 ? mesQ : hoje.getMonth() + 1;
	const empresa = regras.inteiro(q.empresa);
	if (empresa && ctx.empresaLiberada && !(await ctx.empresaLiberada(empresa))) throw regras.erro(403, 'A empresa escolhida não está liberada para você.');

	const { vendedores, departamento } = await vendedoresVisiveis(lista(q.vendedores ?? q.vendedor), regras.inteiro(q.departamento), ctx);
	return { ano, mes, empresa, departamento, vendedores };
}

/**
 * Metas que tocam o ano, das empresas visíveis (e da empresa escolhida ou de todas), com os vendedores. Meta inativa não
 * vale enquanto está em andamento ou no futuro (é o jeito de tirá-la do dashboard); depois de encerrada continua no
 * histórico, porque há quem inative a meta quando o período acaba (dp: 64 inativas).
 */
async function metasDoAno(f, ctx, hoje = new Date()) {
	const ini = `${f.ano}-01-01`;
	const fim = `${f.ano}-12-31`;
	const daEmpresa = f.empresa ? 'AND m.LIG_ID_FILIAL IN (0, :empresa)' : '';
	const metas = await b.consultar(`SELECT m.ID_META, m.DESCRICAO, m.DATA_INICIAL, m.DATA_FINAL, m.LIG_ID_FILIAL, m.CONSIDERAR_IMPOSTOS,
			m.CONSIDERAR_DEVOLUCOES, m.CONSIDERAR_FRETES
		FROM ${b.PRI()}.metas m
		WHERE m.ID_META <> 0 AND (IFNULL(m.ATIVO, 'S') <> 'N' OR m.DATA_FINAL < :hoje) AND m.DATA_INICIAL <= :fim AND m.DATA_FINAL >= :ini ${ctx.filiaisMeta || ''} ${daEmpresa}
		ORDER BY m.DATA_INICIAL, m.ID_META`, { ini, fim, empresa: f.empresa, hoje: dr.calendario(ini, fim, hoje).hoje });
	if (!metas.length || (Array.isArray(f.vendedores) && !f.vendedores.length)) return [];
	const valores = await b.consultar(`SELECT LIG_ID_META AS meta, LIG_ID_VENDEDOR AS vendedor, VALOR_META AS valor
		FROM ${b.PRI()}.metas_vendedor WHERE LIG_ID_META IN (:ids)`, { ids: metas.map((m) => Number(m.ID_META)) });
	return metas.map((m) => {
		const codigo = Number(m.ID_META);
		const porVendedor = new Map();
		for (const l of valores) {
			const v = Number(l.vendedor) || 0;
			if (Number(l.meta) !== codigo || !v || (Array.isArray(f.vendedores) && !f.vendedores.includes(v))) continue;
			porVendedor.set(v, (porVendedor.get(v) || 0) + (Number(l.valor) || 0));
		}
		return {
			codigo, descricao: m.DESCRICAO || '', ini: regras.dataIso(m.DATA_INICIAL), fim: regras.dataIso(m.DATA_FINAL),
			filial: Number(m.LIG_ID_FILIAL) || 0, calc: dr.calculo(m), valores: porVendedor,
		};
	}).filter((m) => m.valores.size);
}

/** Vendas e devoluções de cada meta no trecho do ano até hoje (as regras e os vendedores da própria meta). */
async function realizado(metas, f, ctx, hoje) {
	const h = dr.calendario(`${f.ano}-01-01`, `${f.ano}-12-31`, hoje).hoje;
	const tarefas = metas.map((m) => async () => {
		const ini = m.ini > `${f.ano}-01-01` ? m.ini : `${f.ano}-01-01`;
		let fim = m.fim < `${f.ano}-12-31` ? m.fim : `${f.ano}-12-31`;
		if (fim > h) fim = h;
		if (fim < ini) { m.vendas = []; m.devolucoes = []; return; }
		const criterio = dr.criterioTransacoes(await dashboard.transacoesDaMeta(m.codigo));
		const base = { meta: m.codigo, ini, fim, empresa: m.filial || f.empresa, vendedores: [...m.valores.keys()], criterio };
		[m.vendas, m.devolucoes] = await Promise.all([
			dashboard.somar({ ...base, devolucao: false }, ctx.filiais),
			m.calc.devolucoes ? dashboard.somar({ ...base, devolucao: true }, ctx.filiais) : [],
		]);
	});
	for (let i = 0; i < tarefas.length; i += POR_VEZ) await Promise.all(tarefas.slice(i, i + POR_VEZ).map((t) => t()));
}

/** Meta e realizado do mês (resumo, por vendedor, dia a dia) e de cada mês do ano. */
async function periodo(q, ctx, hoje = new Date()) {
	const f = await filtros(q, ctx, hoje);
	const metas = await metasDoAno(f, ctx, hoje);
	await realizado(metas, f, ctx, hoje);
	const r = pr.montar({ ano: f.ano, mes: f.mes, metas, hoje });
	const { pessoas } = r.vendedores.length ? await dashboard.nomes(r.vendedores.map((v) => v.codigo), []) : { pessoas: new Map() };
	const vendedores = r.vendedores.map((v) => {
		const p = pessoas.get(v.codigo) || {};
		return { ...v, nome: p.nome || `Vendedor ${v.codigo}`, apelido: p.apelido || '', departamento: p.departamento || 0, departamento_nome: p.departamento_nome || '' };
	}).sort((a, c) => (c.percentual ?? -1) - (a.percentual ?? -1) || c.realizado - a.realizado);
	return {
		...r, vendedores,
		filtros: { ano: f.ano, mes: f.mes, empresa: f.empresa, departamento: f.departamento, vendedores: f.vendedores, restrito: Boolean(ctx.vendedorRestrito) },
		empresas_limitadas: Boolean(ctx.filiais),
	};
}

module.exports = { filtros, vendedoresVisiveis, metasDoAno, periodo };
