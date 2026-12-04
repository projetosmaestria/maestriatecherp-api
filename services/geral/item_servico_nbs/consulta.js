const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras dos itens da NBS: estrutura do banco, listagem, o item completo (com os níveis acima dele, quantos códigos
 * estão abaixo e onde ele é usado) e o item com o mesmo código.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const codigoDoErro = (e) => e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);
const semCrase = (banco) => String(banco).replace(/`/g, '');
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);

const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
async function lerEstrutura(tr) {
	const linhas = await b.consultar(`SELECT COLUMN_NAME AS coluna, CHARACTER_MAXIMUM_LENGTH AS tamanho FROM information_schema.COLUMNS
		WHERE TABLE_SCHEMA = :pub AND TABLE_NAME = 'lista_servicos_nbs'`, { pub: semCrase(PUB()) }, tr);
	if (!linhas.length) throw regras.erro(422, 'Este banco ainda não tem a tabela da NBS. Atualize o MaestriaTech desktop e abra a tela de novo.');
	const tam = (c, padrao) => Number((linhas.find((l) => l.coluna === c) || {}).tamanho) || padrao;
	return { tamanhoDescricao: Math.min(tam('DESCRICAO', regras.TAMANHO_DESCRICAO_PADRAO), regras.TAMANHO_DESCRICAO_PADRAO), tamanhoCodigo: tam('CODIGO_SERVICO_NBS', 12) };
}
/** Estrutura do banco (lida uma vez por empresa): { tamanhoDescricao, tamanhoCodigo }. */
function estrutura(tr = null) {
	const cache = cacheEstrutura();
	if (!cache.promessa) cache.promessa = lerEstrutura(tr).catch((e) => { cache.promessa = null; throw e; });
	return cache.promessa;
}

/* Busca como a do desktop (descrição, código NBS pelo começo e código), com o código com ou sem pontos. */
function condicoes(q) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${escaparLike(p)}%`;
		const ou = [`n.DESCRICAO LIKE :t${i}`];
		if (/^[\d.]+$/.test(p) && regras.digitos(p)) {
			repl[`d${i}`] = `${regras.digitos(p)}%`;
			ou.push(`${cat.DIGITOS} LIKE :d${i}`);
		}
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`n.ID = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ords = cat.ORDENACOES();
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, n.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, n.ID ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return `${cat.DIGITOS}, n.ID`; // como o desktop: pelo código NBS
}

/** Nível do código para a tela: { digitos, nome, item } (item = código completo, o que entra na nota). */
function nivelDe(codigo) {
	const n = regras.nivel(codigo);
	return n ? { digitos: n.digitos, nome: n.nome, item: n.digitos === regras.DIGITOS_ITEM } : { digitos: 0, nome: 'Fora do formato', item: false };
}

/** Listagem: { total, data }. */
async function listar(q, { extras = [] } = {}) {
	await estrutura();
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PUB()}.lista_servicos_nbs n WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT n.ID, TRIM(n.CODIGO_SERVICO_NBS) AS CODIGO_SERVICO_NBS, n.DESCRICAO
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PUB()}.lista_servicos_nbs n WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const data = linhas.map((l) => ({
		id: Number(l.ID), codigo_servico_nbs: l.CODIGO_SERVICO_NBS || '', descricao: String(l.DESCRICAO || '').trim(), nivel: nivelDe(l.CODIGO_SERVICO_NBS),
		...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
	}));
	return { total, data };
}

/* Onde o item (ID) fica gravado. As tabelas ou colunas que o banco não tem são ignoradas. */
const USOS = () => [
	{ nome: 'nota(s) fiscal(is)', sql: `SELECT COUNT(*) n FROM ${PRI()}.cad_nf WHERE ITEM_SERVICO_NBS = :id` },
	{ nome: 'espelho(s) de nota', sql: `SELECT COUNT(*) n FROM ${PRI()}.cad_nf_espelho WHERE ITEM_SERVICO_NBS = :id` },
	{ nome: 'orçamento(s)', sql: `SELECT COUNT(*) n FROM ${PRI()}.cad_orca WHERE ITEM_SERVICO_NBS = :id` },
	{ nome: 'ordem(ns) de faturamento', sql: `SELECT COUNT(*) n FROM ${PRI()}.ordens_fatur WHERE ITEM_SERVICO_NBS = :id` },
	{ nome: 'pré-nota(s) de serviço', sql: `SELECT COUNT(*) n FROM ${PRI()}.prenota_servico WHERE ITEM_SERVICO_NBS = :id` },
	{ nome: 'contrato(s) de administração', sql: `SELECT COUNT(*) n FROM ${PRI()}.contrato_adm WHERE ITEM_SERVICO_NBS = :id` },
	{ nome: 'regra(s) de IBS e CBS', sql: `SELECT COUNT(DISTINCT REGRA_IBSCBS_ID) n FROM ${PRI()}.itens_regra_ibscbs WHERE TIPO = 'B' AND ITEM_ID = :id` },
];
/** Tabelas que guardam o ID do item (para o código do item novo ficar acima de qualquer um gravado). */
const TABELAS_ID = () => ['cad_nf', 'cad_nf_espelho', 'cad_orca', 'ordens_fatur', 'prenota_servico', 'contrato_adm']
	.map((t) => `${PRI()}.${t}`);

async function contar(sql, repl, tr) {
	try {
		const [r] = await b.consultar(sql, repl, tr);
		return Number(r.n) || 0;
	} catch (e) {
		if (TABELA_AUSENTE.includes(codigoDoErro(e))) return 0;
		throw e;
	}
}

/** Onde o item é usado: ['12 nota(s) fiscal(is)', ...]. */
async function usosDoItem(id, tr = null) {
	const usos = [];
	for (const u of USOS()) {
		const n = await contar(u.sql, { id }, tr);
		if (n) usos.push(`${n.toLocaleString('pt-BR')} ${u.nome}`);
	}
	return usos;
}

/** Item gravado (colunas). null se não existe. `travar` = FOR UPDATE (alteração). */
async function bruta(id, tr = null, { travar = false } = {}) {
	const [c] = await b.consultar(`SELECT ID, TRIM(CODIGO_SERVICO_NBS) AS CODIGO_SERVICO_NBS, DESCRICAO FROM ${PUB()}.lista_servicos_nbs WHERE ID = :id ${travar ? 'FOR UPDATE' : ''}`,
		{ id: Number(id) || 0 }, tr);
	return c || null;
}

/** Item completo no formato da tela: com o nível, os níveis acima (caminho), quantos códigos estão abaixo e os usos. */
async function ler(id, tr = null) {
	const c = await bruta(id, tr);
	if (!c) return null;
	const codigo = c.CODIGO_SERVICO_NBS || '';
	const acima = regras.ancestrais(codigo);
	const caminho = acima.length ? await b.consultar(`SELECT n.ID AS id, TRIM(n.CODIGO_SERVICO_NBS) AS codigo, n.DESCRICAO AS descricao FROM ${PUB()}.lista_servicos_nbs n
		WHERE ${cat.DIGITOS} IN (:acima) ORDER BY CHAR_LENGTH(${cat.DIGITOS})`, { acima }, tr) : [];
	const d = regras.digitos(codigo);
	const [abaixo] = d && regras.nivel(codigo) ? await b.consultar(`SELECT COUNT(*) AS n FROM ${PUB()}.lista_servicos_nbs n WHERE ${cat.DIGITOS} LIKE :p AND ${cat.DIGITOS} <> :d`,
		{ p: `${escaparLike(d)}%`, d }, tr) : [{ n: 0 }];
	return {
		id: Number(c.ID), codigo_servico_nbs: codigo, descricao: String(c.DESCRICAO || '').trim(), nivel: nivelDe(codigo),
		caminho: caminho.map((x) => ({ id: Number(x.id), codigo: x.codigo, descricao: String(x.descricao || '').trim() })), abaixo: Number(abaixo.n) || 0,
		usos: await usosDoItem(Number(c.ID), tr),
	};
}

/** Item com o mesmo código NBS (pelos dígitos, como a nota fiscal do desktop procura), sem ser o `id`. */
async function mesmoCodigo(codigo, id, tr) {
	const [l] = await b.consultar(`SELECT n.ID AS id, TRIM(n.CODIGO_SERVICO_NBS) AS codigo, n.DESCRICAO AS descricao FROM ${PUB()}.lista_servicos_nbs n
		WHERE ${cat.DIGITOS} = :d AND n.ID <> :id LIMIT 1`, { d: regras.digitos(codigo), id: Number(id) || 0 }, tr);
	return l || null;
}

module.exports = { LIMITE_LISTA, estrutura, condicoes, listar, usosDoItem, bruta, ler, mesmoCodigo, nivelDe, TABELAS_ID, USOS };
