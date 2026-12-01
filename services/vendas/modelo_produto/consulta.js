const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const cat = require('./catalogo');

/* Leitura dos modelos de produto: listagem (só ativos por padrão) e o modelo com o uso nos produtos. */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;

function condicoes(q) {
	const where = ['m.ID <> 0'];
	const repl = {};
	if (q.mostrar_inativos !== '1') where.push("IFNULL(m.ATIVO, 'S') <> 'N'");
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`m.DESCRICAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`m.ID = :n${i}`); }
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
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo]} ${direcao}, m.ID`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, m.ID`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'm.DESCRICAO, m.ID';
}

const basico = (l) => ({
	id: Number(l.ID), descricao: l.DESCRICAO || '', ativo: l.ATIVO === 'N' ? 'N' : 'S',
	cadastro: l.DATA_CADASTRO && String(l.DATA_CADASTRO) > '1900' ? l.DATA_CADASTRO : null,
});

/** Listagem: { total, data, resumo: { inativos } }. */
async function listar(q, { extras = [] } = {}) {
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${cat.PUB()}.modelo_produto m WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT m.* ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${cat.PUB()}.modelo_produto m WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const [inat] = await b.consultar(`SELECT COUNT(*) AS n FROM ${cat.PUB()}.modelo_produto WHERE ATIVO = 'N'`);
	return {
		total, resumo: { inativos: Number(inat.n) },
		data: linhas.map((l) => ({ ...basico(l), ...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])) })),
	};
}

async function bruta(id, t = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT * FROM ${cat.PUB()}.modelo_produto WHERE ID = :id AND ID <> 0 ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return l || null;
}

async function uso(id, t = null) {
	const [u] = await b.consultar(`SELECT COUNT(*) AS produtos FROM ${cat.PUB()}.cad_prod WHERE ID_MODELO = :id`, { id: Number(id) || 0 }, t);
	const exemplos = await b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao FROM ${cat.PUB()}.cad_prod WHERE ID_MODELO = :id ORDER BY DESCRICAO LIMIT 10`, { id: Number(id) || 0 }, t);
	return { produtos: Number(u.produtos) || 0, exemplos: exemplos.map((e) => ({ codigo: Number(e.codigo), descricao: e.descricao })) };
}

/** Modelo com o uso. null se não existe. */
async function ler(id, t = null) {
	const l = await bruta(id, t);
	if (!l) return null;
	return { ...basico(l), uso: await uso(l.ID, t) };
}

module.exports = { LIMITE_LISTA, condicoes, listar, bruta, uso, ler, basico };
