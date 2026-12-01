const b = require('../../financeiro/baixa/banco');
const ranque = require('../ranqueamento_vendas/consulta');
const t = require('./tabelas');
const r = require('./contatos_efetuados_regras');

/*
 * Relatório Contatos Efetuados (u_relatorioContatosEfetuados do desktop), só leitura: os contatos com os clientes no
 * período e, por data, por vendedor ou no total, as vendas e a quantidade de notas. Regras em contatos_efetuados_regras.
 * ctx: { usuario (vendedor logado), pode: { outros_vendedores }, filiais (' AND CN.FILIAL IN (...)' das liberadas) }.
 */

const numero = (v) => Number(v) || 0;

/**
 * Contatos distintos (o GROUP BY do desktop): o menor ID de cada contato e para quantos clientes ele foi lançado.
 * A mensagem entra pelo CRC32 (agrupar pelo texto deixava a consulta várias vezes mais lenta); vendedor e cliente
 * inexistentes saem na junção de fora (JUNCOES), como no desktop.
 */
function contatosDistintos(f) {
	const { sql, params } = r.condicoesContatos(f);
	return {
		sql: `SELECT MIN(a.ID_AUDITORIA) AS id, COUNT(*) AS clientes
			FROM ${b.PUB()}.cad_clie_auditoria a
			WHERE ${sql}
			GROUP BY a.LIG_ID_USUARIO, a.DATA_REGISTRO, a.HORA_REGISTRO, a.\`STATUS\`, a.REGISTRO, a.EFETIVADO, CRC32(IFNULL(a.MENSAGEM, ''))`,
		params,
	};
}

const LINHA = () => `a.ID_AUDITORIA AS id, DATE_FORMAT(a.DATA_REGISTRO, '%Y-%m-%d') AS data, TIME_FORMAT(a.HORA_REGISTRO, '%H:%i:%s') AS hora,
	a.\`STATUS\` AS canal, a.EFETIVADO AS efetivado, a.MENSAGEM AS mensagem, a.LIG_ID_CLIENTE AS cliente, TRIM(c.NOME) AS cliente_nome,
	a.LIG_ID_USUARIO AS vendedor, TRIM(b.NOME) AS vendedor_nome_completo, TRIM(b.APELIDO) AS vendedor_apelido, d.clientes`;

const JUNCOES = () => `JOIN ${b.PUB()}.cad_clie_auditoria a ON a.ID_AUDITORIA = d.id
	JOIN ${b.PUB()}.cad_vend b ON b.CODIGO = a.LIG_ID_USUARIO
	JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = a.LIG_ID_CLIENTE`;

function descreverLinha(l, f, p) {
	const vendedorNome = r.nomeVendedor(l.vendedor_nome_completo, l.vendedor_apelido, p.exibir_apelido);
	const grupo = f.agrupar === 'nenhum' ? '' : String(l.grupo);
	return {
		id: numero(l.id), data: l.data, hora: l.hora, canal: l.canal, canal_nome: t.CANAIS[l.canal] || l.canal, efetivado: l.efetivado === 'S',
		mensagem: l.mensagem || '', cliente: numero(l.cliente), cliente_nome: l.cliente_nome || '', vendedor: numero(l.vendedor), vendedor_nome: vendedorNome,
		clientes: numero(l.clientes), grupo,
	};
}

/** Vendas (bruto, descontos, notas) e devoluções agrupadas por data ou vendedor (ou no total), com os filtros. */
async function vendasPor(por, f, ctx, p) {
	const chave = { data: "DATE_FORMAT(CN.DATA_SAIDA_ENTRADA, '%Y-%m-%d')", vendedor: 'CN.VEND1', total: "''" }[por];
	const cond = ["CN.CANCELADA <> 'S'", 'CN.DATA_SAIDA_ENTRADA BETWEEN :de AND :ate'];
	const params = { de: f.de, ate: f.ate };
	if (f.empresa) { cond.push('CN.FILIAL = :empresa'); params.empresa = f.empresa; }
	if (f.vendedor) { cond.push('CN.VEND1 = :vendedor'); params.vendedor = f.vendedor; }
	if (f.cliente) { cond.push("CN.CODIGO_CLI_FOR = :cliente AND CN.CLI_FOR = 'C'"); params.cliente = f.cliente; }
	const filiais = ctx.filiais || '';
	const transacao = p.com_transacoes
		? ` AND EXISTS (SELECT 1 FROM ${b.PRI()}.parametros_ranquevendas_transacao mt WHERE mt.LIG_ID_TRANSACAO = CN.TRANSACAO AND mt.FILIAL_TRANSACAO = CN.FILIAL)` : '';
	const de = `FROM ${b.PRI()}.cad_nf CN
		JOIN ${b.PRI()}.transacoes T ON T.CODIGO = CN.TRANSACAO AND T.FILIAL = CN.FILIAL
		JOIN ${b.PRI()}.mvto_produtos MP ON MP.CHAVE_MVTO = CN.CODIGO AND MP.TIPO = 'F'`;
	const [vendas, devolucoes] = await Promise.all([
		b.consultar(`SELECT ${chave} AS chave, SUM(MP.TOTAL) AS bruto, SUM(MP.VALOR_DESCONTO) AS desconto, COUNT(DISTINCT CN.CODIGO) AS notas
			${de} WHERE ${cond.join(' AND ')} AND T.ENT_SAI = 'S'${transacao}${filiais} GROUP BY 1`, params),
		p.descontar_devolucoes
			? b.consultar(`SELECT ${chave} AS chave, SUM(MP.TOTAL) AS devolucao ${de} WHERE ${cond.join(' AND ')} AND T.TIPO = 'D'${filiais} GROUP BY 1`, params)
			: [],
	]);
	const devol = new Map(devolucoes.map((d) => [String(d.chave), numero(d.devolucao)]));
	return new Map(vendas.map((v) => [String(v.chave), {
		vendas: r.vendaLiquida({ bruto: v.bruto, desconto: v.desconto, devolucao: devol.get(String(v.chave)) }, p), notas: numero(v.notas),
	}]));
}

/** Contatos por grupo e os nomes do grupo. */
async function contagemGrupos(f, base) {
	const { chave } = r.agrupamento(f.agrupar);
	return b.consultar(`SELECT ${chave} AS chave, COUNT(*) AS contatos, MIN(TRIM(b.NOME)) AS nome, MIN(TRIM(b.APELIDO)) AS apelido, MIN(TRIM(c.NOME)) AS cliente_nome
		FROM (${base.sql}) d ${JUNCOES()} GROUP BY 1`, base.params);
}

/** Grupos com o rótulo, os contatos e (por data ou vendedor) as vendas e notas; geral = do período todo. */
async function totalizar(f, ctx, p, base, { incluirVendedoresSemContato = false } = {}) {
	const comVendas = f.agrupar === 'data' || f.agrupar === 'vendedor';
	const [total, contagem, vendasGrupo] = await Promise.all([
		vendasPor('total', f, ctx, p),
		contagemGrupos(f, base),
		comVendas ? vendasPor(f.agrupar, f, ctx, p) : new Map(),
	]);
	const grupos = new Map(contagem.map((g) => [String(g.chave), {
		chave: String(g.chave), contatos: numero(g.contatos),
		vendedor_nome: r.nomeVendedor(g.nome, g.apelido, p.exibir_apelido), cliente_nome: g.cliente_nome || '',
	}]));
	// No relatório por vendedor, também quem vendeu no período sem nenhum contato
	if (incluirVendedoresSemContato && f.agrupar === 'vendedor') {
		const faltando = [...vendasGrupo.keys()].filter((k) => !grupos.has(k) && Number(k) > 0);
		if (faltando.length) {
			const nomes = await b.consultar(`SELECT CODIGO AS chave, TRIM(NOME) AS nome, TRIM(APELIDO) AS apelido FROM ${b.PUB()}.cad_vend WHERE CODIGO IN (:c)`, { c: faltando.map(Number) });
			for (const n of nomes) grupos.set(String(n.chave), { chave: String(n.chave), contatos: 0, vendedor_nome: r.nomeVendedor(n.nome, n.apelido, p.exibir_apelido), cliente_nome: '' });
		}
	}
	for (const g of grupos.values()) {
		g.rotulo = r.rotuloGrupo(f.agrupar, g);
		const v = vendasGrupo.get(g.chave);
		Object.assign(g, comVendas ? { vendas: v ? v.vendas : 0, notas: v ? v.notas : 0 } : { vendas: null, notas: null });
	}
	const geral = { contatos: contagem.reduce((soma, g) => soma + numero(g.contatos), 0), ...(total.get('') || { vendas: 0, notas: 0 }) };
	if (f.agrupar === 'nenhum') grupos.clear();
	return { grupos, geral };
}

const parametrosDaTela = (p) => ({ casas_decimais: p.casas_decimais, divisor: p.divisor, exibir_apelido: p.exibir_apelido, descontar_devolucoes: p.descontar_devolucoes, com_transacoes: p.com_transacoes });

/** Opções da tela: empresas liberadas, canais, agrupamentos, período inicial, o vendedor logado e os parâmetros. */
async function opcoes(ctx) {
	const [empresas, p, usuario] = await Promise.all([
		b.consultar(`SELECT e.FILIAL AS codigo, TRIM(COALESCE(NULLIF(TRIM(e.NOME_REDUZ), ''), e.NOME_FANTASIA)) AS nome FROM ${b.PRI()}.empresas e
			WHERE 1 = 1 ${ctx.filiaisEmpresa || ''} ORDER BY e.FILIAL`),
		ranque.lerParametros(),
		ranque.lerUsuario(ctx.usuario),
	]);
	return {
		empresas: empresas.map((e) => ({ codigo: numero(e.codigo), texto: `${String(e.codigo).padStart(3, '0')} / ${e.nome || ''}` })),
		canais: t.CANAIS, agrupamentos: t.AGRUPAMENTOS_CONTATOS, periodo: r.mesDe(), maximo_dias: t.LIMITES.contatosDias,
		usuario: { codigo: usuario.codigo, nome: r.nomeVendedor(usuario.nome, usuario.apelido, p.exibir_apelido) },
		pode: { outros_vendedores: Boolean(ctx.pode.outros_vendedores) }, parametros: parametrosDaTela(p),
	};
}

/** Lista paginada (offset, limit) na ordem do agrupamento, com os grupos da página e os totais do período. */
async function listar(q, ctx) {
	const f = r.normalizarFiltros(q, ctx);
	const p = await ranque.lerParametros();
	const base = contatosDistintos(f);
	const { chave, ordem } = r.agrupamento(f.agrupar);
	const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 300);
	const offset = Math.max(Number(q.offset) || 0, 0);
	const [linhas, totais] = await Promise.all([
		b.consultar(`SELECT ${LINHA()}, ${chave} AS grupo FROM (${base.sql}) d ${JUNCOES()} ORDER BY ${ordem} LIMIT :limit OFFSET :offset`, { ...base.params, limit, offset }),
		totalizar(f, ctx, p, base),
	]);
	const total = totais.geral.contatos;
	const data = linhas.map((l) => descreverLinha(l, f, p));
	const grupos = {};
	for (const l of data) if (f.agrupar !== 'nenhum' && totais.grupos.has(l.grupo)) grupos[l.grupo] = totais.grupos.get(l.grupo);
	return {
		total, data, grupos, agrupar: f.agrupar, parametros: parametrosDaTela(p), totais: totais.geral,
	};
}

/** Nomes dos filtros escolhidos, para a descrição. */
async function nomesDosFiltros(f) {
	const [[empresa], [vendedor], [cliente]] = await Promise.all([
		f.empresa ? b.consultar(`SELECT TRIM(COALESCE(NULLIF(TRIM(NOME_REDUZ), ''), NOME_FANTASIA)) AS nome FROM ${b.PRI()}.empresas WHERE FILIAL = :c`, { c: f.empresa }) : [{}],
		f.vendedor ? b.consultar(`SELECT TRIM(NOME) AS nome FROM ${b.PUB()}.cad_vend WHERE CODIGO = :c`, { c: f.vendedor }) : [{}],
		f.cliente ? b.consultar(`SELECT TRIM(NOME) AS nome FROM ${b.PUB()}.cad_clie WHERE CODIGO = :c`, { c: f.cliente }) : [{}],
	]);
	return { empresa: empresa && empresa.nome, vendedor: vendedor && vendedor.nome, cliente: cliente && cliente.nome };
}

/**
 * Relatório completo (PDF, planilha): todas as linhas (até o limite do formato) na ordem do agrupamento, os grupos em
 * ordem com os totais (por vendedor, também quem vendeu sem contato) e o total geral.
 */
async function relatorio(q, ctx) {
	const f = r.normalizarFiltros(q, ctx);
	const p = await ranque.lerParametros();
	const base = contatosDistintos(f);
	const { chave, ordem } = r.agrupamento(f.agrupar);
	const maximo = q.formato === 'pdf' ? t.LIMITES.contatosRelatorio : t.LIMITES.exportacao;
	const [linhas, totais, nomes] = await Promise.all([
		b.consultar(`SELECT ${LINHA()}, ${chave} AS grupo FROM (${base.sql}) d ${JUNCOES()} ORDER BY ${ordem} LIMIT :maximo`, { ...base.params, maximo }),
		totalizar(f, ctx, p, base, { incluirVendedoresSemContato: true }),
		nomesDosFiltros(f),
	]);
	const data = linhas.map((l) => descreverLinha(l, f, p));
	// Grupos na ordem das linhas; depois os que ficaram além do limite e (por vendedor) quem vendeu sem contato, por nome
	const naOrdem = [...new Set(data.map((l) => l.grupo))].filter((g) => totais.grupos.has(g));
	const resto = [...totais.grupos.keys()].filter((g) => !naOrdem.includes(g)).map((g) => totais.grupos.get(g)).sort((x, y) => x.rotulo.localeCompare(y.rotulo));
	return {
		agrupar: f.agrupar, linhas: data, grupos: [...naOrdem.map((g) => totais.grupos.get(g)), ...resto],
		total: totais.geral.contatos, limitado: totais.geral.contatos > data.length, geral: totais.geral,
		parametros: parametrosDaTela(p), descricao: r.descricaoFiltros(f, nomes),
	};
}

module.exports = { opcoes, listar, relatorio, vendasPor };
