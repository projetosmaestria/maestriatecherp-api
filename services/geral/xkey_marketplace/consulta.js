const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras dos cadastros do Xkey Marketplace (genéricas, pela definição): listagem com o uso, registro completo e o
 * uso para a exclusão. As tabelas de uso que o banco não tem (bancos sem a atualização do desktop) ficam de fora.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;

/** Tabelas que o banco tem (por empresa, conferido uma vez). */
const cacheTabelas = bancoEmpresa.porEmpresa(() => ({}));
async function tabelasDoBanco() {
	const cache = cacheTabelas();
	if (!cache.tabelas) {
		const prefixo = bancoEmpresa.prefixo();
		const linhas = await b.consultar(`SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA IN (:pri, :pub)
			AND TABLE_NAME IN ('categoria_plug4market', 'subcategoria_plug4market', 'canais_vendas_plug4market', 'integracao_plug4market_canais',
				'faturamento_pedido_plug4market', 'produto_plug4market_canais', 'grade_plug4market_canais', 'padronizado_plug4market_canais')`,
		{ pri: `${prefixo}_principal`, pub: `${prefixo}_publico` });
		cache.tabelas = new Set(linhas.map((l) => `${l.s.endsWith('_publico') ? 'publico' : 'principal'}.${l.t}`));
	}
	return cache.tabelas;
}

/** Usos da definição que o banco tem. */
async function usosDoBanco(def) {
	const tabelas = await tabelasDoBanco();
	return def.usos().filter((u) => !u.tabela || tabelas.has(`${u.banco}.${u.tabela}`));
}

/** Confere se o banco tem a tabela do cadastro (422 com o aviso para atualizar o desktop). */
async function conferirTabela(def) {
	const tabelas = await tabelasDoBanco();
	if (!tabelas.has(`principal.${def.tabelaLog}`)) throw regras.erro(422, `Este banco ainda não tem o cadastro de ${def.plural} do MaestriaTech Marketplace. Atualize o MaestriaTech desktop e abra a tela de novo.`);
}

const selecaoUsos = (usos) => usos.map((u) => `, ${u.sql} AS uso_${u.chave}`).join('');
const selecaoCampos = (def) => Object.entries(def.campos).map(([chave, c]) => (c.tipo === 'data'
	? `DATE_FORMAT(NULLIF(x.${c.coluna}, '0000-00-00'), '%Y-%m-%d') AS ${chave}` : `x.${c.coluna} AS ${chave}`)).join(', ');
const selecaoExtras = (def) => Object.entries(def.extras || {}).map(([k, sql]) => `, TRIM(${sql}) AS ${k}`).join('');
const FROM = (def) => `FROM ${def.tabela()} x ${def.juncoes ? def.juncoes() : ''}`;

/** Uso do registro: { <chave>: n, texto, total }. */
function uso(l, usos) {
	const partes = usos.map((u) => [u, Number(l[`uso_${u.chave}`]) || 0]).filter(([, n]) => n);
	return {
		...Object.fromEntries(usos.map((u) => [u.chave, Number(l[`uso_${u.chave}`]) || 0])),
		total: partes.reduce((s, [, n]) => s + n, 0),
		texto: partes.map(([u, n]) => `${n.toLocaleString('pt-BR')} ${u.rotulo}`).join(', ') || 'Sem uso',
	};
}

/** Linha no formato da tela. */
function paraTela(def, l, usos) {
	const r = { codigo: Number(l.codigo) };
	for (const [chave, c] of Object.entries(def.campos)) {
		const v = l[chave];
		r[chave] = c.tipo === 'inteiro' || c.tipo === 'referencia' ? (Number(v) || 0) : (v ?? '');
	}
	for (const k of Object.keys(def.extras || {})) r[k] = l[k] || '';
	if (usos.length) r.uso = uso(l, usos);
	return r;
}

async function condicoes(def, q, usos) {
	const where = [];
	const t = regras.condicoesTexto(def, q.texto);
	if (t.sql) where.push(t.sql);
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(def, usos), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.length ? where.join(' AND ') : '1 = 1', params: t.params };
}

function ordem(def, q) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ords = cat.ordenacoes(def);
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo]} ${direcao}, x.ID ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return def.ordem;
}

/** Listagem: { total, data }. somente_total=1 devolve só o total. */
async function listar(def, q = {}) {
	await conferirTabela(def);
	const usos = await usosDoBanco(def);
	const cond = await condicoes(def, q, usos);
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total ${FROM(def)} WHERE ${cond.where}`, cond.params);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT x.ID AS codigo, ${selecaoCampos(def)} ${selecaoExtras(def)} ${selecaoUsos(usos)}
		${FROM(def)} WHERE ${cond.where} ORDER BY ${ordem(def, q)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.params);
	return { total, data: linhas.map((l) => paraTela(def, l, usos)) };
}

/** Registro completo (com o uso), ou null. */
async function ler(def, id, t = null, { travar = false } = {}) {
	await conferirTabela(def);
	const usos = await usosDoBanco(def);
	const [l] = await b.consultar(`SELECT x.ID AS codigo, ${selecaoCampos(def)} ${selecaoExtras(def)} ${selecaoUsos(usos)}
		${FROM(def)} WHERE x.ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return l ? paraTela(def, l, usos) : null;
}

/** Referências para os campos do tipo referencia (busca do formulário): { data: [{ codigo, nome }], total }. */
async function opcoesReferencia(def, chaveCampo, q = {}) {
	const campo = def.campos[chaveCampo];
	if (!campo || campo.tipo !== 'referencia') throw regras.erro(404, 'Campo não encontrado.');
	const r = campo.referencia;
	const c = ['1 = 1'];
	const p = {};
	const busca = String(q.texto ?? '').trim().slice(0, 60);
	if (busca) { c.push(`(${r.nome} LIKE :t OR ${r.codigo} = :n)`); p.t = `%${busca}%`; p.n = Number(busca) || -1; }
	const limit = Math.min(Math.max(Number(q.limit) || 30, 1), 100);
	const offset = Math.max(0, Number(q.offset) || 0);
	const [linhas, [n]] = await Promise.all([
		b.consultar(`SELECT ${r.codigo} AS codigo, TRIM(${r.nome}) AS nome FROM ${r.tabela()} WHERE ${c.join(' AND ')} AND ${r.codigo} > 0 ORDER BY TRIM(${r.nome}), ${r.codigo} LIMIT ${limit} OFFSET ${offset}`, p),
		b.consultar(`SELECT COUNT(*) AS n FROM ${r.tabela()} WHERE ${c.join(' AND ')} AND ${r.codigo} > 0`, p),
	]);
	return { data: linhas.map((l) => ({ codigo: Number(l.codigo), nome: l.nome || '' })), total: Number(n.n) };
}

module.exports = { LIMITE_LISTA, tabelasDoBanco, usosDoBanco, conferirTabela, listar, ler, opcoesReferencia };
