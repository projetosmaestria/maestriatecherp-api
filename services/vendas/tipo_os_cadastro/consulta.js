const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/* Leitura dos tipos de OS: listagem, tipo completo com a lista de status e o uso, e a busca de status. */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;

function condicoes(q) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`t.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`t.CODIGO = :n${i}`); }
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
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo]} ${direcao}, t.CODIGO`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, t.CODIGO`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 't.DESCRICAO, t.CODIGO';
}

const basico = (l) => ({ codigo: Number(l.CODIGO), descricao: String(l.DESCRICAO || '').trim(), exigir_laudo: l.EXIGIR_LAUDO === 'S' ? 'S' : 'N', exigir_status: l.EXIGIR_STATUS === 'S' ? 'S' : 'N' });
const exigencias = (t) => [t.exigir_laudo === 'S' && 'Laudo', t.exigir_status === 'S' && 'Status'].filter(Boolean);

/** Listagem: { total, data }. */
async function listar(q, { extras = [] } = {}) {
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${cat.PUB()}.tipos_os t WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT t.* ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${cat.PUB()}.tipos_os t WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return {
		total,
		data: linhas.map((l) => {
			const t = basico(l);
			return { ...t, exigencias: exigencias(t), ...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])) };
		}),
	};
}

async function bruta(codigo, t = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT * FROM ${cat.PUB()}.tipos_os WHERE CODIGO = :c ${travar ? 'FOR UPDATE' : ''}`, { c: Number(codigo) || 0 }, t);
	return l || null;
}

/** Lista de status do tipo, em ordem de item. */
async function listaStatus(codigo, t = null) {
	const linhas = await b.consultar(`SELECT s.ITEM, s.STATUS, s.OBRIGATORIO, TRIM(cs.DESCRICAO) AS DESCRICAO, cs.COR, cs.SITUACAO
		FROM ${cat.PUB()}.status_tipo_os s LEFT JOIN ${cat.PUB()}.cad_status cs ON cs.CODIGO = s.STATUS WHERE s.TIPO_OS = :c ORDER BY s.ITEM, s.CODIGO`, { c: Number(codigo) || 0 }, t);
	return linhas.map((l) => ({
		item: Number(l.ITEM), status: Number(l.STATUS), obrigatorio: l.OBRIGATORIO === 'S' ? 'S' : 'N',
		descricao: l.DESCRICAO || '(status não encontrado)', cor: l.DESCRICAO ? regras.corHex(l.COR) : null, ativo: l.SITUACAO !== 'False',
	}));
}

async function uso(codigo, t = null) {
	const [u] = await b.consultar(`SELECT COUNT(*) AS os FROM ${cat.PRI()}.cad_orca WHERE TIPO_OS = :c`, { c: Number(codigo) || 0 }, t);
	return { os: Number(u.os) || 0 };
}

/** Tipo completo: lista de status e uso. null se não existe. */
async function ler(codigo, t = null) {
	const l = await bruta(codigo, t);
	if (!l) return null;
	const tipo = basico(l);
	const [status, u] = await Promise.all([listaStatus(l.CODIGO, t), uso(l.CODIGO, t)]);
	return { ...tipo, exigencias: exigencias(tipo), status, uso: u };
}

/** Busca de status (publico.cad_status) para a lista: texto, ativos por padrão, paginada. */
async function buscarStatus(q = {}) {
	const where = ['cs.CODIGO > 0'];
	const repl = {};
	if (q.todos !== '1') where.push("IFNULL(cs.SITUACAO, 'True') <> 'False'");
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 6).forEach((p, i) => {
		repl[`t${i}`] = `%${p}%`;
		where.push(/^\d+$/.test(p) ? `(cs.DESCRICAO LIKE :t${i} OR cs.CODIGO = ${Number(p)})` : `cs.DESCRICAO LIKE :t${i}`);
	});
	const limit = Math.min(parseInt(q.limit, 10) || 20, 100);
	const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
	const [tot] = await b.consultar(`SELECT COUNT(*) AS n FROM ${cat.PUB()}.cad_status cs WHERE ${where.join(' AND ')}`, repl);
	const linhas = await b.consultar(`SELECT cs.CODIGO, TRIM(cs.DESCRICAO) AS DESCRICAO, cs.COR, cs.SITUACAO FROM ${cat.PUB()}.cad_status cs
		WHERE ${where.join(' AND ')} ORDER BY cs.DESCRICAO LIMIT ${limit} OFFSET ${offset}`, repl);
	return { total: Number(tot.n), data: linhas.map((l) => ({ codigo: Number(l.CODIGO), descricao: l.DESCRICAO, cor: regras.corHex(l.COR), ativo: l.SITUACAO !== 'False' })) };
}

module.exports = { LIMITE_LISTA, condicoes, listar, bruta, listaStatus, uso, ler, buscarStatus, basico };
