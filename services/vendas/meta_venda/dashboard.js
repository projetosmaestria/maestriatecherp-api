const b = require('../../financeiro/baixa/banco');
const regras = require('./regras');
const consulta = require('./consulta');
const dr = require('./dashboard_regras');
const rq = require('../ranqueamento_vendas/regras');

/*
 * Consultas do Dashboard de metas (só leitura). Uma consulta para as vendas e uma para as devoluções, somadas por
 * vendedor, empresa e dia (o desktop fazia uma consulta por dia e gravava em metas_analise; aqui não grava nada).
 *
 *   vendas      notas de saída não canceladas nem denegadas, no período da meta (data de saída), da empresa da meta
 *               (ou de todas as liberadas ao usuário), das transações da meta ou, sem elas, das de venda (tipo V)
 *   devoluções  notas de entrada de devolução de venda (tipo D/P) dos mesmos vendedores, no mesmo período e empresa;
 *               com devoluções na lista de transações da meta, só elas
 *   itens       produtos (mvto_produtos, faturamento, não cancelados) e serviços (mvto_servicos), com os impostos de
 *               mvto_tributos quando existem (item sem a linha de impostos continua contando)
 * ctx: { filiais (condição para CN.FILIAL), filiaisEmpresa (para e.FILIAL), empresaLiberada(codigo), restrito, usuario }.
 */

const LIMITE_NOTAS = 2000;
// Cliente (ou fornecedor, na devolução de compra lançada como venda): nome fantasia em destaque e a razão social
const RAZAO = "TRIM(IF(CN.CLI_FOR = 'F', F.RAZAO_SOCIAL, C.NOME))";
const FANTASIA = "TRIM(IF(CN.CLI_FOR = 'F', F.NOME_FANTASIA, C.APELIDO))";

/** Transações gravadas na meta, com o tipo e se é de entrada ou saída. */
function transacoesDaMeta(id) {
	return b.consultar(`SELECT mt.LIG_ID_TRANSACAO AS codigo, mt.FILIAL_TRANSACAO AS filial, T.ENT_SAI AS ent_sai, T.TIPO AS tipo
		FROM ${b.PRI()}.metas_transacao mt LEFT JOIN ${b.PRI()}.transacoes T ON T.CODIGO = mt.LIG_ID_TRANSACAO AND T.FILIAL = mt.FILIAL_TRANSACAO
		WHERE mt.LIG_ID_META = :id`, { id });
}

const NA_LISTA = () => `EXISTS (SELECT 1 FROM ${b.PRI()}.metas_transacao mt WHERE mt.LIG_ID_META = :meta AND mt.LIG_ID_TRANSACAO = CN.TRANSACAO AND mt.FILIAL_TRANSACAO = CN.FILIAL)`;

/**
 * Condições das notas (vendas ou devoluções). o = { meta, ini, fim, empresa, vendedor, vendedores, departamento, dia, criterio, devolucao }.
 * Devolve { sql, params } para o WHERE (apelidos CN = cad_nf, T = transacoes).
 */
function condicoes(o, filiais = '') {
	const cond = [
		'CN.DATA_SAIDA_ENTRADA BETWEEN :ini AND :fim', "IFNULL(CN.CANCELADA, 'N') <> 'S'",
		"IFNULL(CN.SITUACAO_NFE, '') <> 'D'", "IFNULL(CN.SITUACAO_NFSE, '') <> 'D'",
	];
	const params = { meta: o.meta, ini: o.ini, fim: o.fim };
	if (o.devolucao) {
		cond.push(`T.ENT_SAI = 'E' AND T.TIPO IN (${dr.TIPOS_DEVOLUCAO.map((t) => `'${t}'`).join(', ')})`);
		if (o.criterio.devolucoes_por_lista) cond.push(NA_LISTA());
	} else {
		cond.push("T.ENT_SAI = 'S'");
		cond.push(o.criterio.vendas_por_lista ? NA_LISTA() : "T.TIPO = 'V'");
	}
	if (o.empresa) { cond.push('CN.FILIAL = :empresa'); params.empresa = o.empresa; }
	if (o.vendedor) { cond.push('CN.VEND1 = :vendedor'); params.vendedor = o.vendedor; }
	if (Array.isArray(o.vendedores) && o.vendedores.length) { cond.push('CN.VEND1 IN (:vendedores)'); params.vendedores = o.vendedores; }
	if (o.departamento !== undefined && o.departamento !== null) {
		cond.push(`CN.VEND1 IN (SELECT v.CODIGO FROM ${b.PUB()}.cad_vend v WHERE IFNULL(v.DEPARTAMENTO_ID, 0) = :departamento)`);
		params.departamento = o.departamento;
	}
	if (o.dia) { cond.push('CN.DATA_SAIDA_ENTRADA = :dia'); params.dia = o.dia; }
	return { sql: cond.join(' AND ') + (filiais || ''), params };
}

/** Itens (produtos e serviços) das notas que atendem `where`, um por linha: nota, vendedor, empresa, dia e valores. */
function itens(where) {
	const pri = b.PRI();
	const de = `FROM ${pri}.cad_nf CN FORCE INDEX (DATA_SAIDA_ENTRADA) JOIN ${pri}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL`;
	const nota = 'CN.CODIGO AS nota, CN.VEND1 AS vendedor, CN.FILIAL AS filial, CN.DATA_SAIDA_ENTRADA AS dia';
	return `SELECT ${nota}, MP.TOTAL AS bruto, MP.VALOR_DESCONTO AS desconto, MP.FRETE AS frete,
			IFNULL(TR.VALOR_ICMS, 0) + IFNULL(TR.VALOR_FCP, 0) + IFNULL(TR.VALOR_PIS, 0) + IFNULL(TR.VALOR_COFINS, 0) AS impostos
		${de}
		JOIN ${pri}.mvto_produtos MP ON MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F' AND IFNULL(MP.CANCELADA, 'N') <> 'S'
		LEFT JOIN ${pri}.mvto_tributos TR ON TR.CHAVE_MVTO = MP.CHAVE_MVTO AND TR.PRODUTO = MP.PRODUTO AND TR.ITEM = MP.ITEM AND TR.PROD_SERV = 'P'
		WHERE ${where}
		UNION ALL
		SELECT ${nota}, MS.TOTAL AS bruto, MS.VALOR_DESCONTO AS desconto, 0 AS frete,
			IFNULL(TR.VALOR_ISS, 0) + IFNULL(TR.VALOR_PIS, 0) + IFNULL(TR.VALOR_COFINS, 0) AS impostos
		${de}
		JOIN ${pri}.mvto_servicos MS ON MS.CHAVE_MVTO = CN.CODIGO AND IFNULL(MS.CANCELADA, 'N') <> 'S'
		LEFT JOIN ${pri}.mvto_tributos TR ON TR.CHAVE_MVTO = MS.CHAVE_MVTO AND TR.PRODUTO = MS.SERVICO AND TR.ITEM = MS.ITEM AND TR.PROD_SERV = 'S'
		WHERE ${where}`;
}

const VALORES = 'SUM(x.bruto) AS bruto, SUM(x.desconto) AS desconto, SUM(x.frete) AS frete, SUM(x.impostos) AS impostos';

/** Somas por vendedor, empresa e dia. */
async function somar(o, filiais) {
	const c = condicoes(o, filiais);
	const linhas = await b.consultar(`SELECT x.vendedor, x.filial, DATE_FORMAT(x.dia, '%Y-%m-%d') AS dia, ${VALORES}, COUNT(DISTINCT x.nota) AS notas
		FROM (${itens(c.sql)}) x GROUP BY x.vendedor, x.filial, x.dia`, c.params);
	return linhas.map((l) => ({ ...l, vendedor: Number(l.vendedor) || 0, filial: Number(l.filial) || 0 }));
}

/** Nomes, apelidos e departamentos dos vendedores; nomes e cores dos departamentos. */
async function nomes(vendedores, departamentos) {
	const pessoas = new Map();
	const deps = new Map();
	if (vendedores.length) {
		const linhas = await b.consultar(`SELECT v.CODIGO AS codigo, TRIM(v.NOME) AS nome, TRIM(IFNULL(v.APELIDO, '')) AS apelido, IFNULL(v.DEPARTAMENTO_ID, 0) AS departamento,
				TRIM(IFNULL(d.DESCRICAO, '')) AS departamento_nome, d.COR AS cor
			FROM ${b.PUB()}.cad_vend v LEFT JOIN ${b.PRI()}.departamento d ON d.ID = v.DEPARTAMENTO_ID WHERE v.CODIGO IN (:cods)`, { cods: vendedores });
		for (const l of linhas) {
			pessoas.set(Number(l.codigo), { nome: l.nome || '', apelido: l.apelido || '', departamento: Number(l.departamento) || 0, departamento_nome: l.departamento_nome, cor: rq.corDelphi(l.cor) });
		}
	}
	const codDeps = [...new Set([...departamentos, ...[...pessoas.values()].map((p) => p.departamento)].filter(Boolean))];
	if (codDeps.length) {
		const linhas = await b.consultar(`SELECT ID AS codigo, TRIM(DESCRICAO) AS nome, COR AS cor FROM ${b.PRI()}.departamento WHERE ID IN (:cods)`, { cods: codDeps });
		for (const l of linhas) deps.set(Number(l.codigo), { nome: l.nome || '', cor: rq.corDelphi(l.cor) });
	}
	return { pessoas, departamentos: deps };
}

/** Empresas liberadas ao usuário, para o filtro da tela. */
async function empresas(filiaisEmpresa) {
	const linhas = await b.consultar(`SELECT e.FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) AS nome
		FROM ${b.PRI()}.empresas e WHERE e.FILIAL > 0 ${filiaisEmpresa || ''} ORDER BY e.FILIAL`);
	return linhas.map((l) => ({ codigo: Number(l.codigo), nome: l.nome || '' }));
}

/** Meta, filtros e critérios comuns ao painel e às notas. null quando a meta não existe ou é de empresa não liberada. */
async function preparar(id, q, ctx) {
	const m = await consulta.bruta(id);
	if (!m) return null;
	const filialMeta = Number(m.LIG_ID_FILIAL) || 0;
	if (filialMeta && !(await ctx.empresaLiberada(filialMeta))) return null;
	const f = dr.normalizarFiltros(q, { filialMeta, restrito: ctx.restrito, usuario: ctx.usuario });
	if (f.empresa && !(await ctx.empresaLiberada(f.empresa))) throw regras.erro(403, 'A empresa escolhida não está liberada para você.');
	const ini = regras.dataIso(m.DATA_INICIAL);
	const fim = regras.dataIso(m.DATA_FINAL);
	const criterio = dr.criterioTransacoes(await transacoesDaMeta(Number(m.ID_META)));
	return { m, f, ini, fim, criterio, calc: dr.calculo(m), base: { meta: Number(m.ID_META), ini, fim, empresa: f.empresa, vendedor: f.vendedor, criterio } };
}

/** Dashboard da meta: vendedores, departamentos, totais, série e as opções da tela. null = não encontrada. */
async function painel(id, q, ctx, hoje = new Date()) {
	const p = await preparar(id, q, ctx);
	if (!p) return null;
	const { m, f, ini, fim, criterio, calc, base } = p;
	const codigo = Number(m.ID_META);
	const [vendas, devolucoes, metasV, metasD, opcoesEmpresas] = await Promise.all([
		somar({ ...base, devolucao: false }, ctx.filiais),
		somar({ ...base, devolucao: true }, ctx.filiais),
		b.consultar(`SELECT LIG_ID_VENDEDOR AS codigo, VALOR_META AS valor FROM ${b.PRI()}.metas_vendedor WHERE LIG_ID_META = :codigo`, { codigo }),
		b.consultar(`SELECT LIG_ID_DEPARTAMENTO AS codigo, VALOR_META AS valor FROM ${b.PRI()}.metas_departamento WHERE LIG_ID_META = :codigo`, { codigo }),
		empresas(ctx.filiaisEmpresa),
	]);
	const metasVendedor = new Map(metasV.map((l) => [Number(l.codigo), dr.r2(l.valor)]));
	const metasDepartamento = new Map(metasD.map((l) => [Number(l.codigo), dr.r2(l.valor)]));
	const codVendedores = [...new Set([...metasVendedor.keys(), ...vendas.map((l) => l.vendedor), ...devolucoes.map((l) => l.vendedor)])];
	const { pessoas, departamentos } = await nomes(codVendedores, [...metasDepartamento.keys()]);
	const cal = dr.calendario(ini, fim, hoje);
	const r = dr.montar({ vendas, devolucoes, calc, metasVendedor, metasDepartamento, pessoas, departamentos, cal, f });
	const filialMeta = Number(m.LIG_ID_FILIAL) || 0;
	const nomeEmpresa = (c) => { const e = opcoesEmpresas.find((x) => x.codigo === c); return e ? `${c} - ${e.nome}` : `${c}`; };
	return {
		meta: {
			codigo, descricao: m.DESCRICAO, ativo: m.ATIVO === 'N' ? 'N' : 'S', periodo: consulta.periodo(m), filial: filialMeta,
			texto_empresa: filialMeta ? nomeEmpresa(filialMeta) : 'Todas', calculo: calc,
			transacoes: { qtd: criterio.qtd, vendas_por_lista: criterio.vendas_por_lista, devolucoes_por_lista: criterio.devolucoes_por_lista },
			total_vendedores: dr.r2([...metasVendedor.values()].reduce((s, v) => s + v, 0)), total_departamentos: dr.r2([...metasDepartamento.values()].reduce((s, v) => s + v, 0)),
		},
		filtros: { empresa: f.empresa, vendedor: f.vendedor, serie: f.serie, restrito: f.restrito },
		calendario: cal,
		...r,
		empresas: filialMeta ? opcoesEmpresas.filter((e) => e.codigo === filialMeta) : opcoesEmpresas,
		// Sem todas as empresas liberadas, o realizado conta só as liberadas (a tela avisa quais)
		empresas_limitadas: Boolean(ctx.filiais),
	};
}

/**
 * Notas que compõem o realizado (vendas e devoluções), para conferir um vendedor, um departamento ou um dia:
 * q = { vendedor, departamento, dia, empresa }. Devolve { total, limite, data }, as mais recentes primeiro.
 */
async function notas(id, q, ctx) {
	const p = await preparar(id, q, ctx);
	if (!p) return null;
	const { f, calc, base } = p;
	const o = { ...base };
	if (!f.restrito && q.departamento !== undefined && q.departamento !== '') o.departamento = regras.inteiro(q.departamento);
	const dia = regras.data(q.dia);
	if (dia) o.dia = dia;
	const pri = b.PRI();
	const pub = b.PUB();
	const consultaNotas = async (devolucao) => {
		const c = condicoes({ ...o, devolucao }, ctx.filiais);
		return b.consultar(`SELECT y.*, CN.NUMERO_NF AS numero, CN.SERIE AS serie, CN.FILIAL AS filial, DATE_FORMAT(CN.DATA_SAIDA_ENTRADA, '%Y-%m-%d') AS data,
				CN.TRANSACAO AS transacao, TRIM(T.NOME) AS transacao_nome, CN.VEND1 AS vendedor, TRIM(IFNULL(CV.APELIDO, CV.NOME)) AS vendedor_nome,
				CN.CODIGO_CLI_FOR AS cliente, ${RAZAO} AS cliente_razao, COALESCE(NULLIF(${FANTASIA}, ''), ${RAZAO}) AS cliente_nome, CN.TOTAL_NF AS total_nf
			FROM (SELECT x.nota, ${VALORES} FROM (${itens(c.sql)}) x GROUP BY x.nota) y
			JOIN ${pri}.cad_nf CN ON CN.CODIGO = y.nota
			LEFT JOIN ${pri}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
			LEFT JOIN ${pub}.cad_vend CV ON CV.CODIGO = CN.VEND1
			LEFT JOIN ${pub}.cad_clie C ON C.CODIGO = CN.CODIGO_CLI_FOR AND CN.CLI_FOR = 'C'
			LEFT JOIN ${pub}.cad_forn F ON F.CODIGO = CN.CODIGO_CLI_FOR AND CN.CLI_FOR = 'F'
			ORDER BY CN.DATA_SAIDA_ENTRADA DESC, CN.CODIGO DESC LIMIT ${LIMITE_NOTAS + 1}`, c.params);
	};
	const [vendas, devolucoes] = await Promise.all([consultaNotas(false), consultaNotas(true)]);
	const formatar = (l, tipo) => {
		const valor = dr.valorConsiderado(l, calc);
		const conta = tipo === 'venda' || calc.devolucoes;
		return {
			tipo, nota: Number(l.nota), numero: Number(l.numero) || 0, serie: l.serie, filial: Number(l.filial) || 0, data: l.data,
			transacao: Number(l.transacao) || 0, transacao_nome: l.transacao_nome || '', vendedor: Number(l.vendedor) || 0, vendedor_nome: l.vendedor_nome || '',
			cliente: Number(l.cliente) || 0, cliente_nome: l.cliente_nome || '', cliente_razao: l.cliente_razao || '', total_nf: dr.r2(l.total_nf),
			bruto: dr.r2(l.bruto), desconto: dr.r2(l.desconto), frete: dr.r2(l.frete), impostos: dr.r2(l.impostos),
			valor, efeito: conta ? (tipo === 'venda' ? valor : -valor) : 0,
		};
	};
	const data = [...vendas.map((l) => formatar(l, 'venda')), ...devolucoes.map((l) => formatar(l, 'devolucao'))]
		.sort((a, c) => (a.data < c.data ? 1 : a.data > c.data ? -1 : c.nota - a.nota));
	return { total: Math.min(data.length, LIMITE_NOTAS), limite: data.length > LIMITE_NOTAS, data: data.slice(0, LIMITE_NOTAS) };
}

/**
 * Metas para o seletor do dashboard (393.06, sem depender da 393.01 do cadastro): das empresas liberadas (ou de
 * todas), as mais recentes primeiro; sem a 033.17, só as que têm meta para o próprio vendedor. `atual` = a meta ativa
 * vigente hoje (a mais recente), senão a mais recente já iniciada.
 */
async function metasDoDashboard(ctx, hoje = new Date()) {
	const permitidas = ctx.filiaisMeta || '';
	const doVendedor = ctx.restrito ? `AND EXISTS (SELECT 1 FROM ${b.PRI()}.metas_vendedor mv WHERE mv.LIG_ID_META = m.ID_META AND mv.LIG_ID_VENDEDOR = :usuario)` : '';
	const linhas = await b.consultar(`SELECT m.ID_META AS codigo, m.DESCRICAO AS descricao, m.ATIVO AS ativo, m.LIG_ID_FILIAL AS filial, m.DATA_INICIAL, m.DATA_FINAL,
			TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) AS nome_empresa
		FROM ${b.PRI()}.metas m LEFT JOIN ${b.PRI()}.empresas e ON e.FILIAL = m.LIG_ID_FILIAL
		WHERE m.ID_META <> 0 ${permitidas} ${doVendedor}
		ORDER BY m.DATA_INICIAL DESC, m.ID_META DESC LIMIT 300`, { usuario: Number(ctx.usuario) || 0 });
	const h = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}-${String(hoje.getDate()).padStart(2, '0')}`;
	const data = linhas.map((l) => {
		const filial = Number(l.filial) || 0;
		return {
			codigo: Number(l.codigo), descricao: l.descricao || '', ativo: l.ativo === 'N' ? 'N' : 'S', filial,
			texto_empresa: filial ? `${filial} - ${l.nome_empresa || ''}` : 'Todas', periodo: consulta.periodo(l),
		};
	});
	const vigente = data.find((m) => m.ativo === 'S' && m.periodo.inicial <= h && h <= m.periodo.final) || data.find((m) => m.periodo.inicial <= h) || data[0];
	return { atual: vigente ? vigente.codigo : 0, data };
}

module.exports = { LIMITE_NOTAS, transacoesDaMeta, condicoes, itens, somar, nomes, painel, notas, metasDoDashboard };
