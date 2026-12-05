const b = require('../../financeiro/baixa/banco');
const { ErroBaixa } = b;
const regras = require('./regras');
const consulta = require('./consulta');
const tr = require('./tempo_real_regras');

/*
 * Consultas do Ranqueamento de Vendas em Tempo Real (u_dashboardRanqueVendasTempoReal.pas), só leitura. As vendas, as
 * devoluções, os vendedores do ranque e os parâmetros são os mesmos do Ranqueamento de Vendas (consulta.js); aqui entram
 * as metas do período, os pedidos e os clientes da carteira de cada vendedor.
 * ctx: { filiais (condição para CN.FILIAL), filiaisPedido (para c.FILIAL), permitidas (null = todas, ou a lista),
 *        empresaLiberada(codigo) }.
 */

const CACHE_MS = 30 * 1000;
const cache = new Map();

/** Filiais das metas: a escolhida (e as de todas as empresas) ou as liberadas ao usuário. */
function condicaoFilialMeta(f, ctx) {
	if (f.empresa) return { sql: 'AND m.LIG_ID_FILIAL IN (0, :empresa)', params: { empresa: f.empresa } };
	if (ctx.permitidas === null) return { sql: '', params: {} };
	return { sql: 'AND m.LIG_ID_FILIAL IN (:filiaisMeta)', params: { filiaisMeta: [0, ...ctx.permitidas] } };
}

/** Metas ativas que cruzam o período (valor já dividido pelo divisor), por vendedor. */
async function metas(f, ctx, p, de, ate) {
	const filial = condicaoFilialMeta(f, ctx);
	const linhas = await b.consultar(`
		SELECT mv.LIG_ID_VENDEDOR AS vendedor, mv.VALOR_META AS valor,
		       DATE_FORMAT(m.DATA_INICIAL, '%Y-%m-%d') AS de, DATE_FORMAT(m.DATA_FINAL, '%Y-%m-%d') AS ate
		FROM ${b.PRI()}.metas_vendedor mv JOIN ${b.PRI()}.metas m ON m.ID_META = mv.LIG_ID_META
		WHERE m.ATIVO = 'S' AND m.DATA_INICIAL <= :ate AND m.DATA_FINAL >= :de ${filial.sql}
		${f.vendedor ? 'AND mv.LIG_ID_VENDEDOR = :vendedor' : ''}`,
	{ de, ate, vendedor: f.vendedor, ...filial.params });
	return linhas.map((l) => ({ ...l, valor: (Number(l.valor) || 0) / p.divisor }));
}

/** Metas ativas em andamento hoje, para a escolha do período "da meta" (o desktop abria a consulta de metas). */
async function metasEmAndamento(f, ctx, hoje) {
	const filial = condicaoFilialMeta(f, ctx);
	const linhas = await b.consultar(`
		SELECT m.ID_META AS codigo, TRIM(m.DESCRICAO) AS descricao, m.LIG_ID_FILIAL AS empresa,
		       DATE_FORMAT(m.DATA_INICIAL, '%Y-%m-%d') AS de, DATE_FORMAT(m.DATA_FINAL, '%Y-%m-%d') AS ate
		FROM ${b.PRI()}.metas m
		WHERE m.ATIVO = 'S' AND m.DATA_INICIAL <= :hoje AND m.DATA_FINAL >= :hoje ${filial.sql}
		ORDER BY m.DATA_INICIAL DESC, m.ID_META DESC LIMIT 50`, { hoje, ...filial.params });
	return linhas.map((l) => ({ ...l, codigo: Number(l.codigo), empresa: Number(l.empresa) || 0 }));
}

/** Período da meta escolhida (ativa e de uma empresa liberada), ou null. */
async function lerMeta(codigo, ctx) {
	if (!codigo) return null;
	const [m] = await b.consultar(`SELECT ID_META AS codigo, TRIM(DESCRICAO) AS descricao, LIG_ID_FILIAL AS empresa,
		DATE_FORMAT(DATA_INICIAL, '%Y-%m-%d') AS de, DATE_FORMAT(DATA_FINAL, '%Y-%m-%d') AS ate
		FROM ${b.PRI()}.metas WHERE ID_META = :c AND ATIVO = 'S'`, { c: codigo });
	if (!m) throw new ErroBaixa(422, 'A meta escolhida não existe ou não está ativa.');
	if (Number(m.empresa) && !(await ctx.empresaLiberada(m.empresa))) throw new ErroBaixa(403, 'A meta escolhida é de uma empresa que não está liberada para você.');
	if (!(m.de <= m.ate)) throw new ErroBaixa(422, 'A meta escolhida está com o período inválido.');
	return { ...m, codigo: Number(m.codigo), empresa: Number(m.empresa) || 0 };
}

/**
 * Pedidos de cada vendedor no período, como o desktop: aprovados ou faturados (AP, AI, FI, FP), sem brinde (tipo de
 * pedido 1), pela data do pedido; total = produtos + serviços (dividido pelo divisor).
 */
async function pedidos(f, ctx, p, de, ate, vendedores) {
	if (!vendedores.length) return new Map();
	const linhas = await b.consultar(`
		SELECT c.VENDEDOR AS vendedor, COUNT(*) AS quantidade, IFNULL(SUM(c.TOTAL_PRODUTOS + c.TOTAL_SERVICOS), 0) AS total
		FROM ${b.PRI()}.cad_orca c
		WHERE c.DATA_PEDIDO BETWEEN :de AND :ate AND c.SITUACAO IN ('AP', 'AI', 'FI', 'FP') AND IFNULL(c.TIPO_PEDIDO, 0) <> 1
		  AND c.VENDEDOR IN (:vendedores) ${f.empresa ? 'AND c.FILIAL = :empresa' : ''} ${ctx.filiaisPedido}
		GROUP BY c.VENDEDOR`, { de, ate, vendedores, empresa: f.empresa });
	return new Map(linhas.map((l) => [Number(l.vendedor), { quantidade: Number(l.quantidade) || 0, total: (Number(l.total) || 0) / p.divisor }]));
}

/** Clientes ativos da carteira de cada vendedor (cadastro do cliente: vendedor e ativo). */
async function clientes(vendedores) {
	if (!vendedores.length) return new Map();
	const linhas = await b.consultar(`SELECT VENDEDOR AS vendedor, COUNT(*) AS qtd FROM ${b.PUB()}.cad_clie
		WHERE ATIVO = 'S' AND VENDEDOR IN (:vendedores) GROUP BY VENDEDOR`, { vendedores });
	return new Map(linhas.map((l) => [Number(l.vendedor), Number(l.qtd) || 0]));
}

/** Monta o ranking em tempo real (sem cache). */
async function montar(f, ctx, hoje = new Date()) {
	if (f.empresa && !(await ctx.empresaLiberada(f.empresa))) throw new ErroBaixa(403, 'A empresa escolhida não está liberada para você.');
	const meta = f.periodo === 'mes' ? await lerMeta(f.meta, ctx) : null;
	const { de, ate } = tr.periodo(f.periodo, hoje, meta);
	const fp = { ...f, de, ate, visao: 'vendedor' };
	const p = await consulta.lerParametros();
	const [vendas, devolucoes, pessoas, listaMetas, emAndamento] = await Promise.all([
		consulta.somar(fp, ctx, p, { devolucao: false }),
		p.descontar_devolucoes ? consulta.somar(fp, ctx, p, { devolucao: true }) : [],
		consulta.participantes(fp),
		metas(fp, ctx, p, de, ate),
		metasEmAndamento(fp, ctx, tr.iso(hoje)),
	]);
	const cal = tr.calendario(de, ate, hoje);
	const metasPeriodo = tr.metasDoPeriodo(listaMetas, de, ate, hoje);
	// Mínimo: pela meta (proporcional ao período até hoje) ou o fixo dos parâmetros, proporcional aos dias decorridos
	const minimos = p.tipo_minimo === 'CADASTRO_METAS' ? new Map([...metasPeriodo].map(([v, x]) => [v, x.minimo])) : new Map();
	const minimoFixo = tr.minimoFixoDoPeriodo(p.valor_minimo, de, ate, hoje);

	const descritores = new Map(pessoas.map((pe) => [pe.vendedor, {
		chave: pe.vendedor, nome: pe.nome, apelido: pe.apelido, departamento: pe.departamento, departamento_nome: pe.departamento_nome, cor: pe.cor,
	}]));
	const faltando = await consulta.nomesFaltando(fp, vendas.map((v) => Number(v.chave)).filter((c) => c && !descritores.has(c)));
	const descrever = (chave) => {
		if (descritores.has(chave)) return descritores.get(chave);
		const x = faltando.get(chave) || {};
		return { chave, nome: x.nome || `Vendedor ${chave}`, apelido: x.apelido || '', departamento: Number(x.departamento) || 0, departamento_nome: x.departamento_nome || '', cor: x.cor || '' };
	};
	const linhasBase = regras.montarRanking({
		vendas: vendas.map((v) => ({ ...descrever(Number(v.chave)), bruto: (Number(v.bruto) || 0) / p.divisor, desconto: (Number(v.desconto) || 0) / p.divisor })),
		devolucoes: new Map(devolucoes.map((d) => [Number(d.chave), (Number(d.devolucao) || 0) / p.divisor])),
		semVenda: [...descritores.values()],
		minimos, minimoFixo,
	});
	const codigos = linhasBase.map((l) => l.chave).filter(Boolean);
	const [ped, cli] = await Promise.all([pedidos(fp, ctx, p, de, ate, codigos), clientes(codigos)]);
	const linhas = tr.completar(linhasBase, cal, { metas: metasPeriodo, pedidos: ped, clientes: cli });
	return {
		filtros: { ...f, de, ate }, parametros: p, calendario: cal, meta, metas_disponiveis: emAndamento,
		linhas, totais: tr.totais(linhas), departamentos: f.agrupar === 'departamento' ? tr.agruparPorDepartamento(linhas) : null,
		gerado_em: new Date().toISOString(),
	};
}

/** Com cache curto (30 s): várias telas abertas na TV não refazem as consultas a cada atualização. */
async function tempoReal(f, ctx, chaveUsuario, { atualizar = false, prefixo = '' } = {}) {
	const chave = `${prefixo}|${chaveUsuario}|${JSON.stringify(f)}`;
	const guardado = cache.get(chave);
	if (!atualizar && guardado && Date.now() - guardado.quando < CACHE_MS) return guardado.dados;
	const dados = await montar(f, ctx);
	cache.set(chave, { quando: Date.now(), dados });
	if (cache.size > 300) cache.delete(cache.keys().next().value);
	return dados;
}

module.exports = { tempoReal, montar, metas, metasEmAndamento, lerMeta, pedidos, clientes };
