const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leitura das características: listagem (com o uso em produtos, padronizados e orçamentos) e a característica completa.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;

// principal.carac_orca não existe em todos os bancos: confere uma vez por empresa
const temOrcamentos = new Map();
async function opcoesBanco(t = null) {
	const chave = bancoEmpresa.chave();
	if (!temOrcamentos.has(chave)) {
		const [r] = await b.consultar(`SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = :s AND TABLE_NAME = 'carac_orca'`,
			{ s: `${bancoEmpresa.prefixo()}_principal` }, t);
		temOrcamentos.set(chave, Number(r.n) > 0);
	}
	return { orcamentos: temOrcamentos.get(chave) };
}

function condicoes(q, opcoes) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`c.DESCRICAO LIKE :t${i}`, `c.DESCRICAO_REDUZIDA LIKE :t${i}`, `c.UNIDADE LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`c.CODIGO = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(opcoes), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, c.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, c.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'c.DESCRICAO, c.CODIGO';
}

const calculo = (l) => ({ peso: l.UTILIZADA_CALCULO_PESO === 'S', volume: l.UTILIZADA_CALCULO_VOLUME === 'S' });
const basico = (l) => ({
	codigo: Number(l.CODIGO), descricao: l.DESCRICAO, descricao_reduzida: l.DESCRICAO_REDUZIDA || '', unidade: l.UNIDADE,
	tipo: l.TIPO || 'NUMERO', calculo: calculo(l),
});

/** Listagem: { total, data }. */
async function listar(q, { extras = [] } = {}) {
	const opcoes = await opcoesBanco();
	const cond = condicoes(q, opcoes);
	const catalogo = cat.colunas(opcoes);
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${cat.PUB()}.caracteristicas c WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT c.* ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${cat.PUB()}.caracteristicas c WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return { total, data: linhas.map((l) => ({ ...basico(l), ...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])) })) };
}

/** Onde a característica é usada: quantidades e os valores que não são números (para a troca de tipo). */
async function uso(codigo, t = null) {
	const { orcamentos } = await opcoesBanco(t);
	const [u] = await b.consultar(`SELECT
		(SELECT COUNT(*) FROM ${cat.PUB()}.carac_prod x WHERE x.CARAC = :c) AS produtos,
		(SELECT COUNT(*) FROM ${cat.PUB()}.caracteristica_padronizado x WHERE x.CARACTERISTICA_ID = :c) AS padronizados,
		${orcamentos ? `(SELECT COUNT(DISTINCT x.ORCAMENTO) FROM ${cat.PRI()}.carac_orca x WHERE x.CARAC = :c)` : '0'} AS orcamentos,
		(SELECT COUNT(*) FROM ${cat.PUB()}.carac_prod x WHERE x.CARAC = :c AND TRIM(IFNULL(x.VALOR, '')) <> '' AND TRIM(x.VALOR) NOT REGEXP :re) AS texto_produtos,
		(SELECT COUNT(*) FROM ${cat.PUB()}.caracteristica_padronizado x WHERE x.CARACTERISTICA_ID = :c AND TRIM(IFNULL(x.VALOR, '')) <> '' AND TRIM(x.VALOR) NOT REGEXP :re) AS texto_padronizados`,
	{ c: Number(codigo) || 0, re: regras.REGEX_NUMERO }, t);
	return Object.fromEntries(Object.entries(u).map(([k, v]) => [k, Number(v) || 0]));
}

/** Exemplos de produtos com a característica (para a tela mostrar onde é usada). */
async function exemplos(codigo, t = null) {
	return b.consultar(`SELECT p.CODIGO AS codigo, TRIM(p.DESCRICAO) AS descricao, x.VALOR AS valor FROM ${cat.PUB()}.carac_prod x
		JOIN ${cat.PUB()}.cad_prod p ON p.CODIGO = x.PRODUTO WHERE x.CARAC = :c ORDER BY p.DESCRICAO LIMIT 10`, { c: Number(codigo) || 0 }, t);
}

/** Linha bruta (para gravar e para o log). null se não existe. */
async function bruta(codigo, t = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT * FROM ${cat.PUB()}.caracteristicas WHERE CODIGO = :c ${travar ? 'FOR UPDATE' : ''}`, { c: Number(codigo) || 0 }, t);
	return l || null;
}

/** Característica completa, com o uso. null se não existe. */
async function ler(codigo, t = null) {
	const l = await bruta(codigo, t);
	if (!l) return null;
	const [u, ex] = await Promise.all([uso(l.CODIGO, t), t ? Promise.resolve([]) : exemplos(l.CODIGO)]);
	return { ...basico(l), uso: u, exemplos: ex.map((e) => ({ codigo: Number(e.codigo), descricao: e.descricao, valor: e.valor })) };
}

module.exports = { LIMITE_LISTA, opcoesBanco, condicoes, listar, uso, bruta, ler, basico };
