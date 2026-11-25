const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { r2 } = require('../../../utils/valores');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Leituras da limpeza de vendas: as tabelas que existem neste banco (lidas uma vez por empresa; a exclusão pula as que
 * faltam, onde o desktop dava erro), as listas de orçamentos/pedidos e de notas, as opções da tela de notas e o que
 * impede excluir cada registro.
 */

const semCrase = (banco) => String(banco).replace(/`/g, '');
const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;
const cache = bancoEmpresa.porEmpresa(() => ({ estrutura: null }));

async function lerEstrutura() {
	const linhas = await b.consultar(`SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA IN (:bancos)`,
		{ bancos: [semCrase(b.PRI()), semCrase(b.FIN()), semCrase(b.PUB())] });
	const e = { pri: new Set(), fin: new Set(), pub: new Set() };
	const chave = { [semCrase(b.PRI())]: 'pri', [semCrase(b.FIN())]: 'fin', [semCrase(b.PUB())]: 'pub' };
	linhas.forEach((l) => e[chave[l.s]].add(l.t));
	return e;
}
/** { pri, fin, pub }: Sets com as tabelas de cada banco. */
function estrutura() {
	const c = cache();
	if (!c.estrutura) c.estrutura = lerEstrutura().catch((x) => { c.estrutura = null; throw x; });
	return c.estrutura;
}
const banco = (k) => ({ pri: b.PRI(), fin: b.FIN(), pub: b.PUB() }[k]);

/** Orçamentos/pedidos da lista (a grid do desktop), no máximo LIMITE_LISTA: { total, limitado, data, totais }. */
async function listarPedidos(tipo, q = {}, { filiais = '' } = {}) {
	const f = regras.filtrosPedido(tipo, q);
	const { sql, params, data } = regras.condicoesPedido(f, { filiais });
	const linhas = await b.consultar(`SELECT co.CODIGO AS codigo, co.CLIENTE AS cliente, TRIM(cc.NOME) AS cliente_nome, co.VENDEDOR AS vendedor, TRIM(v.NOME) AS vendedor_nome,
			co.TOTAL_GERAL AS total, co.TIPO AS tipo, co.SITUACAO AS situacao, co.FILIAL AS empresa, ${DATA(`DATE(${data})`)} AS data,
			(co.COM_CONTRATO = 'S' OR co.COM_CORTESIA = 'S' OR co.COM_GARANTIA = 'S') AS garantia, co.PRONTA_ENTREGA AS pronta_entrega, co.DESTACAR AS destacado
		FROM ${b.PRI()}.cad_orca co LEFT JOIN ${b.PUB()}.cad_clie cc ON cc.CODIGO = co.CLIENTE LEFT JOIN ${b.PUB()}.cad_vend v ON v.CODIGO = co.VENDEDOR
		WHERE ${sql} ORDER BY co.CODIGO DESC LIMIT ${t.LIMITE_LISTA + 1}`, params);
	const limitado = linhas.length > t.LIMITE_LISTA;
	const data2 = linhas.slice(0, t.LIMITE_LISTA).map((l) => ({
		codigo: Number(l.codigo), cliente: Number(l.cliente) || 0, cliente_nome: l.cliente_nome || '', vendedor: Number(l.vendedor) || 0, vendedor_nome: l.vendedor_nome || '',
		total: r2(l.total), situacao: l.situacao, situacao_nome: t.SITUACOES_NOMES[l.situacao] || l.situacao, gerado_fora: l.tipo !== '1', empresa: Number(l.empresa) || 0,
		data: l.data || '', garantia: Number(l.garantia) === 1, pronta_entrega: l.pronta_entrega === 'S', destacado: l.destacado === 'S',
	}));
	const bl = await bloqueiosPedidos(data2.map((x) => x.codigo));
	data2.forEach((x) => { x.bloqueios = bl.get(x.codigo) || []; });
	return { total: data2.length, limitado, data: data2, totais: { quantidade: data2.length, valor: r2(data2.reduce((s, x) => s + x.total, 0)) }, filtros: f };
}

/** Notas da lista (ExibirDados do desktop), no máximo LIMITE_LISTA. */
/** Confere se o banco tem as tabelas do faturamento (um banco quase vazio não tem). */
async function exigirFaturamento() {
	const e = await estrutura();
	const faltam = ['cad_nf', 'series', 'transacoes'].filter((x) => !e.pri.has(x));
	if (faltam.length) throw regras.erro(422, `Este banco não tem as tabelas do faturamento (${faltam.join(', ')}).`);
}

async function listarNotas(q = {}, { filiais = '' } = {}) {
	await exigirFaturamento();
	const f = regras.filtrosNota(q);
	const { sql, params } = regras.condicoesNota(f, { filiais });
	const linhas = await b.consultar(`SELECT n.CODIGO AS codigo, n.FILIAL AS empresa, TRIM(s.NOME) AS serie, n.NUMERO_NF AS numero, ${DATA('n.DATA_EMISSAO')} AS emissao,
			${DATA('n.DATA_SAIDA_ENTRADA')} AS entrada_saida, n.TOTAL_NF AS total, n.TRANSACAO AS transacao, TRIM(tr.NOME) AS transacao_nome, tr.ENT_SAI AS ent_sai,
			n.CLI_FOR AS cli_for, n.CODIGO_CLI_FOR AS codigo_cli_for, TRIM(IF(n.CLI_FOR = 'F', f.RAZAO_SOCIAL, c.NOME)) AS cli_for_nome,
			TRIM(n.CHAVE_NFE) AS chave, (TRIM(COALESCE(n.PROTOCOLO_NFE, '')) NOT IN ('', '0')) AS autorizada
		FROM ${b.PRI()}.cad_nf n LEFT JOIN ${b.PRI()}.series s ON s.CODIGO = n.SERIE LEFT JOIN ${b.PRI()}.transacoes tr ON tr.FILIAL = n.FILIAL AND tr.CODIGO = n.TRANSACAO
		LEFT JOIN ${b.PUB()}.cad_clie c ON c.CODIGO = n.CODIGO_CLI_FOR AND n.CLI_FOR = 'C' LEFT JOIN ${b.PUB()}.cad_forn f ON f.CODIGO = n.CODIGO_CLI_FOR AND n.CLI_FOR = 'F'
		WHERE ${sql} ORDER BY n.FILIAL, n.DATA_EMISSAO DESC, n.NUMERO_NF LIMIT ${t.LIMITE_LISTA + 1}`, params);
	const limitado = linhas.length > t.LIMITE_LISTA;
	const data = linhas.slice(0, t.LIMITE_LISTA).map((l) => ({
		...l, codigo: Number(l.codigo), empresa: Number(l.empresa) || 0, numero: Number(l.numero) || 0, total: r2(l.total), transacao: Number(l.transacao) || 0,
		transacao_nome: l.transacao_nome || '', serie: l.serie || '', cli_for_nome: l.cli_for_nome || '', codigo_cli_for: Number(l.codigo_cli_for) || 0,
		chave: l.chave || '', autorizada: Number(l.autorizada) === 1, emissao: l.emissao || '', entrada_saida: l.entrada_saida || '',
	}));
	const bl = await bloqueiosNotas(data.map((x) => x.codigo));
	data.forEach((x) => { x.bloqueios = bl.get(x.codigo) || []; });
	return { total: data.length, limitado, data, totais: { quantidade: data.length, valor: r2(data.reduce((s, x) => s + x.total, 0)) }, filtros: f };
}

/** Empresas, transações e séries para os filtros da tela de notas (só as empresas liberadas). */
async function opcoesNotas({ filiais = '' } = {}) {
	await exigirFaturamento();
	const so = (col) => filiais.replace(/n\.FILIAL/g, col);
	const [empresas, transacoes, series] = await Promise.all([
		b.consultar(`SELECT FILIAL AS codigo, TRIM(NOME_REDUZ) AS nome FROM ${b.PRI()}.empresas WHERE FILIAL > 0${so('FILIAL')} ORDER BY FILIAL`),
		b.consultar(`SELECT FILIAL AS empresa, CODIGO AS codigo, TRIM(NOME) AS nome, ENT_SAI AS ent_sai FROM ${b.PRI()}.transacoes WHERE CODIGO > 0${so('FILIAL')} ORDER BY FILIAL, CODIGO`),
		b.consultar(`SELECT CODIGO AS codigo, FILIAL AS empresa, TRIM(NOME) AS nome FROM ${b.PRI()}.series WHERE CODIGO > 0${so('FILIAL')} ORDER BY FILIAL, NOME`),
	]);
	return {
		empresas: empresas.map((e) => ({ codigo: Number(e.codigo), texto: `${String(e.codigo).padStart(3, '0')} - ${e.nome || ''}` })),
		transacoes: transacoes.map((x) => ({ valor: `${x.empresa}-${x.codigo}`, empresa: Number(x.empresa), texto: `${String(x.empresa).padStart(2, '0')}/${String(x.codigo).padStart(3, '0')} - ${x.nome || ''}` })),
		series: series.map((x) => ({ codigo: Number(x.codigo), empresa: Number(x.empresa), texto: `${String(x.empresa).padStart(2, '0')}/${x.nome || ''}` })),
	};
}

/** Motivos que impedem excluir cada código: Map código -> [motivos]. lista = [[banco, tabela, coluna, motivo]]. */
async function bloqueios(codigos, lista, tr = null) {
	const e = await estrutura();
	const mapa = new Map(codigos.map((c) => [c, []]));
	if (!codigos.length) return mapa;
	for (const [bd, tabela, coluna, motivo] of lista) {
		if (!e[bd].has(tabela)) continue;
		const linhas = await b.consultar(`SELECT DISTINCT ${coluna} AS c FROM ${banco(bd)}.${tabela} WHERE ${coluna} IN (:codigos)`, { codigos }, tr);
		linhas.forEach((l) => { const m = mapa.get(Number(l.c)); if (m) m.push(motivo); });
	}
	return mapa;
}

/** Bloqueios dos orçamentos/pedidos (o que o banco não deixa apagar e o desktop não apaga). */
const bloqueiosPedidos = (codigos, tr = null) => bloqueios(codigos, t.BLOQUEIOS_PEDIDO, tr);

/** Bloqueios das notas: títulos em aberto (a regra do desktop) e o que o banco não deixa apagar. */
async function bloqueiosNotas(codigos, tr = null) {
	const e = await estrutura();
	const mapa = await bloqueios(codigos, t.BLOQUEIOS_NOTA, tr);
	for (const tabela of codigos.length ? ['ct_receb', 'ct_pagar'] : []) {
		if (!e.fin.has(tabela)) continue;
		const linhas = await b.consultar(`SELECT DISTINCT CHAVE_MVTO AS c FROM ${b.FIN()}.${tabela}
			WHERE CHAVE_MVTO IN (:codigos) AND (DATA_PGTO IS NULL OR DATA_PGTO = '0000-00-00')`, { codigos }, tr);
		linhas.forEach((l) => { const m = mapa.get(Number(l.c)); if (m && !m.includes('tem títulos em aberto')) m.push('tem títulos em aberto'); });
	}
	return mapa;
}

module.exports = { estrutura, banco, listarPedidos, listarNotas, opcoesNotas, bloqueiosPedidos, bloqueiosNotas };
