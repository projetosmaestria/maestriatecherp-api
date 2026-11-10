const b = require('../../financeiro/baixa/banco');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leitura da classificação de produtos: listagem em ordem de código (a árvore), com o caminho dos pais, a classificação
 * completa e os números usados nas regras (filhas ativas, produtos).
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => cat.PUB();

function condicoes(q) {
	// Como no desktop: começa só com as ativas e ignora as linhas sem nome
	const where = ["c.NOME <> ''"];
	const repl = {};
	if (q.mostrar_inativas !== '1') where.push("c.ATIVO <> 'N'");
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`c.NOME LIKE :t${i}`, `c.COD_CLASSIFICACAO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`c.ID = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.abaixo_de) { repl.abaixo = `${String(q.abaixo_de).trim()}.%`; where.push('c.COD_CLASSIFICACAO LIKE :abaixo'); }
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
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, c.COD_CLASSIFICACAO`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, c.COD_CLASSIFICACAO`;
	} catch (e) { /* ordem inválida: a árvore */ }
	return 'c.COD_CLASSIFICACAO';
}

const basico = (l) => ({
	id: Number(l.ID), classificacao: l.COD_CLASSIFICACAO, nome: l.NOME, nivel: regras.nivel(l.COD_CLASSIFICACAO), ativo: l.ATIVO === 'N' ? 'N' : 'S',
	cadastro: l.DATA_CADASTRO && String(l.DATA_CADASTRO) > '1900' ? l.DATA_CADASTRO : null,
});

/** Nomes dos ancestrais dos códigos: Map código → { id, nome, ativo }. */
async function ancestraisDe(codigos, t = null) {
	const todos = [...new Set(codigos.flatMap((c) => regras.ancestrais(c)))];
	if (!todos.length) return new Map();
	const linhas = await b.consultar(`SELECT ID, NOME, COD_CLASSIFICACAO, ATIVO FROM ${PUB()}.classificacao_produto WHERE COD_CLASSIFICACAO IN (:todos)`, { todos }, t);
	return new Map(linhas.map((l) => [l.COD_CLASSIFICACAO, { id: Number(l.ID), nome: l.NOME, ativo: l.ATIVO === 'N' ? 'N' : 'S' }]));
}
const caminho = (codigo, mapa) => regras.ancestrais(codigo).map((a) => ({ classificacao: a, ...(mapa.get(a) || { id: 0, nome: '(não encontrada)', ativo: 'N' }) }));

/** Listagem: { total, data }. */
async function listar(q, { extras = [] } = {}) {
	const cond = condicoes(q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${PUB()}.classificacao_produto c WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT c.* ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${PUB()}.classificacao_produto c WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const mapa = await ancestraisDe(linhas.map((l) => l.COD_CLASSIFICACAO));
	return {
		total,
		data: linhas.map((l) => ({
			...basico(l), caminho: caminho(l.COD_CLASSIFICACAO, mapa).map((a) => a.nome), fora_padrao: !regras.valido(l.COD_CLASSIFICACAO),
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		})),
	};
}

/** Linha bruta. null se não existe. */
async function bruta(id, t = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT * FROM ${PUB()}.classificacao_produto WHERE ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return l || null;
}
async function porCodigo(codigo, t = null) {
	const [l] = await b.consultar(`SELECT * FROM ${PUB()}.classificacao_produto WHERE COD_CLASSIFICACAO = :codigo`, { codigo }, t);
	return l || null;
}

/** Números usados nas regras de inativar/reativar e mostrados na tela. */
async function uso(codigo, id, t = null) {
	const [u] = await b.consultar(`SELECT
		(SELECT COUNT(*) FROM ${PUB()}.cad_prod p WHERE p.CLASSIFICACAO_ID = :id) AS produtos,
		(SELECT COUNT(*) FROM ${PUB()}.cad_prod p JOIN ${PUB()}.classificacao_produto x ON x.ID = p.CLASSIFICACAO_ID WHERE x.COD_CLASSIFICACAO LIKE :abaixo) AS produtos_abaixo,
		(SELECT COUNT(*) FROM ${PUB()}.classificacao_produto f WHERE f.COD_CLASSIFICACAO LIKE :abaixo) AS abaixo,
		(SELECT COUNT(*) FROM ${PUB()}.classificacao_produto f WHERE f.COD_CLASSIFICACAO LIKE :abaixo AND f.ATIVO <> 'N' AND f.NOME <> '') AS abaixo_ativas`,
	{ id: Number(id) || 0, abaixo: `${codigo}.%` }, t);
	return Object.fromEntries(Object.entries(u).map(([k, v]) => [k, Number(v) || 0]));
}

/** Classificação completa: caminho, uso, filhas diretas e alguns produtos. null se não existe. */
async function ler(id, t = null) {
	const l = await bruta(id, t);
	if (!l) return null;
	const codigo = l.COD_CLASSIFICACAO;
	const [mapa, u, filhas, produtos] = await Promise.all([
		ancestraisDe([codigo], t), uso(codigo, l.ID, t),
		b.consultar(`SELECT ID, NOME, COD_CLASSIFICACAO, ATIVO FROM ${PUB()}.classificacao_produto WHERE COD_CLASSIFICACAO LIKE :abaixo AND NOME <> ''
			AND CHAR_LENGTH(COD_CLASSIFICACAO) - CHAR_LENGTH(REPLACE(COD_CLASSIFICACAO, '.', '')) = :pontos ORDER BY COD_CLASSIFICACAO LIMIT 100`,
		{ abaixo: `${codigo}.%`, pontos: regras.nivel(codigo) }, t),
		b.consultar(`SELECT CODIGO AS codigo, TRIM(DESCRICAO) AS descricao FROM ${PUB()}.cad_prod WHERE CLASSIFICACAO_ID = :id ORDER BY DESCRICAO LIMIT 10`, { id: l.ID }, t),
	]);
	return {
		...basico(l), caminho: caminho(codigo, mapa), fora_padrao: !regras.valido(codigo), uso: u,
		filhas: filhas.map(basico), produtos: produtos.map((p) => ({ codigo: Number(p.codigo), descricao: p.descricao })),
	};
}

/** Sugestão de código para uma nova abaixo do pai (0 = 1º nível): { pai, codigo }. */
async function sugerir(idPai, t = null) {
	const p = Number(idPai) ? await bruta(idPai, t) : null;
	if (Number(idPai) && !p) throw regras.erro(404, `Classificação ${idPai} não encontrada.`);
	const codigoPai = p ? p.COD_CLASSIFICACAO : '';
	const irmaos = await b.consultar(`SELECT COD_CLASSIFICACAO c FROM ${PUB()}.classificacao_produto WHERE ${p ? 'COD_CLASSIFICACAO LIKE :abaixo' : "COD_CLASSIFICACAO NOT LIKE '%.%'"}`,
		{ abaixo: `${codigoPai}.%` }, t);
	return { pai: p ? basico(p) : null, codigo: regras.proximo(codigoPai, irmaos.map((x) => x.c)) };
}

module.exports = { LIMITE_LISTA, condicoes, listar, bruta, porCodigo, uso, ler, sugerir, basico };
