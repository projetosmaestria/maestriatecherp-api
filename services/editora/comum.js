const b = require('../financeiro/baixa/banco');
const bancoEmpresa = require('../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../utils/filtro_avancado');
const db_financeiro = require('../../databases/sq_financeiro');

/*
 * Peças comuns dos cadastros do módulo Editora (SAX desktop: Forms And Units/EDITORA, tabelas editora_* do banco
 * principal). Cada cadastro (tipo_periodico.js, periodicidade.js, periodico.js) descreve a tabela, o filtro avançado,
 * as colunas e a leitura; aqui ficam a listagem com filtros, a ordem e as conferências de texto, data e número.
 */

const PRI = () => bancoEmpresa.banco('principal');
const PUB = () => bancoEmpresa.banco('publico');

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;

const erro = (status, mensagem, detalhes) => new b.ErroBaixa(status, mensagem, detalhes);
/** Texto sem espaços repetidos, como o usuário digitou (sem forçar maiúsculas). */
const texto = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
/** Data AAAA-MM-DD ou '' (data zerada do desktop = sem data). */
const data = (v) => b.dataValida(v);
const numero = (v) => {
	if (v === null || v === undefined || v === '') return null;
	if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
	// Texto no formato brasileiro ("1.234,56") ou com ponto decimal ("1234.56")
	const t = String(v).trim();
	const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t);
	return Number.isFinite(n) ? n : NaN;
};
const inteiro = (v) => {
	const n = numero(v);
	return n === null || Number.isNaN(n) ? n : Math.trunc(n);
};
const escaparLike = (t) => `%${t.replace(/[\\%_]/g, (c) => '\\' + c)}%`;

// Código do registro: `id` ou a coluna de `def.chave` (ex.: CODIGO nos contratos)
const chaveDe = (def) => `${def.alias}.${def.chave || 'id'}`;

/**
 * Condições da listagem: texto (cada palavra em alguma das colunas de busca; número também no código) e o filtro
 * avançado compilado pelo catálogo do cadastro.
 */
function condicoes(q, def) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		const ou = def.busca.map((c) => `${c} LIKE :t${i}`);
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`${chaveDe(def)} = :n${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	// Filtros rápidos próprios do cadastro (ex.: situação do periódico)
	if (def.filtros) def.filtros(q, where, repl);
	if (q.avancado) {
		const compilado = compilar(q.avancado, def.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, def, extras) {
	const padrao = def.ordemPadrao;
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && def.ORDENACOES[pedida.campo]) return `${def.ORDENACOES[pedida.campo]} ${direcao}, ${chaveDe(def)} ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, ${chaveDe(def)} ${direcao}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return padrao;
}

/** Listagem { total, data } de um cadastro (def: alias, from, select, busca, campos, colunas, ORDENACOES, ordemPadrao, basico). */
async function listar(q, def, { extras = [] } = {}) {
	const cond = condicoes(q, def);
	const catalogo = def.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${def.from()} WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${def.select()} ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${def.from()} WHERE ${cond.where} ORDER BY ${ordem(q, def, extras)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return { total, data: linhas.map((l) => ({ ...def.basico(l), ...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])) })) };
}

/** Definição com uma condição a mais em todas as consultas (ex.: empresas liberadas, " AND x.FILIAL IN (1)"). */
const comRestricao = (def, sql) => ({
	...def,
	filtros: (q, where, repl) => {
		if (def.filtros) def.filtros(q, where, repl);
		if (sql) where.push(sql.replace(/^\s*AND\s+/, ''));
	},
});

/** Datas informadas viram condição de período sobre a coluna (de e até, cada uma opcional). */
function periodo(where, repl, coluna, nome, { de, ate }) {
	if (data(de)) { where.push(`${coluna} >= :${nome}_de`); repl[`${nome}_de`] = data(de); }
	if (data(ate)) { where.push(`${coluna} <= :${nome}_ate`); repl[`${nome}_ate`] = data(ate); }
}

/** SQL da data como AAAA-MM-DD, nula quando zerada (o desktop grava 0000-00-00 ou 1899-12-30). */
const DATA = (coluna) => `IF(${coluna} > '1900-01-01', DATE_FORMAT(${coluna}, '%Y-%m-%d'), NULL)`;

/** Nome repetido (sem diferenciar maiúsculas de minúsculas): devolve "código - nome" do outro registro ou ''. */
async function repetido(t, tabela, coluna, valor, id) {
	const [r] = await b.consultar(`SELECT id, ${coluna} AS nome FROM ${PRI()}.${tabela} WHERE LOWER(TRIM(${coluna})) = LOWER(:v) AND id <> :id LIMIT 1`,
		{ v: valor, id: Number(id) || 0 }, t);
	return r ? `${r.id} - ${r.nome}` : '';
}

/*
 * Colunas de vínculo que nem todo banco tem (ex.: pro_orca.PERIODICO_ID, criadas por scripts do desktop): confere
 * uma vez por empresa. `banco` é 'principal' ou 'publico'.
 */
const colunasExistentes = new Map();
async function temColuna(banco, tabela, coluna) {
	const chave = `${bancoEmpresa.chave()}|${banco}.${tabela}.${coluna}`;
	if (!colunasExistentes.has(chave)) {
		const [r] = await b.consultar(`SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = :s AND TABLE_NAME = :t AND COLUMN_NAME = :c`,
			{ s: `${bancoEmpresa.prefixo()}_${banco}`, t: tabela, c: coluna });
		colunasExistentes.set(chave, Number(r.n) > 0);
	}
	return colunasExistentes.get(chave);
}

/**
 * Quantos registros usam o código em cada vínculo da lista [{ banco, tabela, coluna, rotulo }]. Vínculo de tabela ou
 * coluna que o banco não tem conta zero. Devolve [{ rotulo, qtd }] só com os que têm uso.
 */
async function usos(vinculos, id, t = null) {
	const lista = [];
	for (const v of vinculos) {
		if (!await temColuna(v.banco, v.tabela, v.coluna)) continue;
		const [r] = await b.consultar(`SELECT COUNT(*) AS n FROM ${bancoEmpresa.banco(v.banco)}.${v.tabela} WHERE ${v.coluna} = :id`, { id: Number(id) || 0 }, t);
		if (Number(r.n)) lista.push({ rotulo: v.rotulo, qtd: Number(r.n) });
	}
	return lista;
}

/** Códigos da URL ("1,2,3") sem repetidos. */
const codigos = (lista) => [...new Set(lista.map(Number).filter((n) => n > 0))];

// Log de alterações no formato da tela: datas em dd/mm/aaaa e valores em reais ("24,90")
const dataLog = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10).split('-').reverse().join('/') : (v || ''));
const moedaLog = (v) => (v === null || v === undefined || v === '' || !Number(v) ? '' : (Number(v) || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

module.exports = {
	b, PRI, PUB, LIMITE_LISTA, erro, texto, data, numero, inteiro, condicoes, ordem, listar, comRestricao, periodo, DATA, repetido, codigos, temColuna, usos, dataLog, moedaLog,
};
