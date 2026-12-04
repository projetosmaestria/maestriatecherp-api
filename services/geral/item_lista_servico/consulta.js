const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leituras dos itens da lista de serviços: estrutura do banco, listagem, o item completo (com os códigos de tributação
 * do município e onde o item e cada código são usados) e o código do item novo. Estrutura (116 bancos): 31 não têm
 * CODIGO_SERVICO_MUNICIPIO e 13 não têm a tabela tributacao_municipio.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const PUB = () => b.PUB();
const PRI = () => b.PRI();
const TABELA_AUSENTE = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'];
const codigoDoErro = (e) => e && ((e.original && e.original.code) || (e.parent && e.parent.code) || e.code);
const semCrase = (banco) => String(banco).replace(/`/g, '');
const escaparLike = (p) => `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;

const cacheEstrutura = bancoEmpresa.porEmpresa(() => ({ promessa: null }));
async function lerEstrutura(tr) {
	const linhas = await b.consultar(`SELECT TABLE_SCHEMA AS banco, TABLE_NAME AS tabela, COLUMN_NAME AS coluna FROM information_schema.COLUMNS
		WHERE (TABLE_SCHEMA = :pub AND TABLE_NAME = 'lista_servicos') OR (TABLE_SCHEMA = :pri AND TABLE_NAME = 'tributacao_municipio')`,
	{ pub: semCrase(PUB()), pri: semCrase(PRI()) }, tr);
	const colunas = new Set(linhas.filter((l) => l.tabela === 'lista_servicos').map((l) => l.coluna));
	if (!colunas.size) throw regras.erro(422, 'Este banco ainda não tem a lista de serviços. Atualize o MaestriaTech desktop e abra a tela de novo.');
	return { colunas, municipio: colunas.has('CODIGO_SERVICO_MUNICIPIO'), tributacao: linhas.some((l) => l.tabela === 'tributacao_municipio') };
}
/** Estrutura do banco (lida uma vez por empresa): { colunas, municipio, tributacao }. */
function estrutura(tr = null) {
	const cache = cacheEstrutura();
	if (!cache.promessa) cache.promessa = lerEstrutura(tr).catch((e) => { cache.promessa = null; throw e; });
	return cache.promessa;
}

/** FROM dos itens: a tabela, ou (banco antigo) ela com o código do município vazio. */
async function fonte(tr = null) {
	const e = await estrutura(tr);
	return e.municipio ? `${PUB()}.lista_servicos` : `(SELECT x.*, NULL AS CODIGO_SERVICO_MUNICIPIO FROM ${PUB()}.lista_servicos x)`;
}

/* Busca como a do desktop (descrição, item e código), com o item em qualquer formato ("1.01", "0101"). */
function condicoes(q, e) {
	const where = ['1 = 1'];
	const repl = {};
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = escaparLike(p);
		repl[`p${i}`] = `${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`l.DESCRICAO LIKE :t${i}`, `TRIM(l.CODIGO_SERVICO) LIKE :p${i}`, `l.CODIGO_SERVICO_MUNICIPIO LIKE :t${i}`];
		if (/^\d+$/.test(p)) { repl[`n${i}`] = Number(p); ou.push(`l.CODIGO = :n${i}`); }
		const item = regras.codigoServico(p);
		if (item) { repl[`i${i}`] = item; ou.push(`TRIM(l.CODIGO_SERVICO) = :i${i}`); }
		if (e.tributacao) ou.push(`EXISTS (SELECT 1 FROM ${PRI()}.tributacao_municipio t WHERE t.CODIGO_SERVICO_ID = l.CODIGO AND t.CODIGO_TRIBUTACAO_MUNICIPIO LIKE :t${i})`);
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos({ tributacao: e.tributacao }), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		const ords = cat.ORDENACOES();
		if (pedida && ords[pedida.campo]) return `${ords[pedida.campo].map((c) => `${c} ${direcao}`).join(', ')}, l.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, l.CODIGO ${direcao}`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'TRIM(l.CODIGO_SERVICO), l.CODIGO'; // como o desktop: pelo item
}

/** Códigos de tributação dos itens: Map código do item → [{ id, codigo, descricao }]. */
async function tributacoesDos(ids, tr = null) {
	const mapa = new Map(ids.map((id) => [id, []]));
	const e = await estrutura(tr);
	if (!ids.length || !e.tributacao) return mapa;
	const linhas = await b.consultar(`SELECT ID AS id, CODIGO_SERVICO_ID AS item, TRIM(CODIGO_TRIBUTACAO_MUNICIPIO) AS codigo, TRIM(COALESCE(DESCRICAO, '')) AS descricao
		FROM ${PRI()}.tributacao_municipio WHERE CODIGO_SERVICO_ID IN (:ids) ORDER BY ID`, { ids }, tr);
	for (const l of linhas) (mapa.get(Number(l.item)) || []).push({ id: Number(l.id), codigo: l.codigo, descricao: l.descricao });
	return mapa;
}

/** Listagem: { total, data }. */
async function listar(q, { extras = [] } = {}) {
	const e = await estrutura();
	const cond = condicoes(q, e);
	const catalogo = cat.colunas();
	const de = await fonte();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total FROM ${de} l WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT l.CODIGO, TRIM(l.CODIGO_SERVICO) AS CODIGO_SERVICO, l.DESCRICAO, l.CODIGO_SERVICO_MUNICIPIO
			${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${de} l WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const trib = await tributacoesDos(linhas.map((l) => Number(l.CODIGO)));
	const data = linhas.map((l) => {
		const t = trib.get(Number(l.CODIGO)) || [];
		return {
			codigo: Number(l.CODIGO), codigo_servico: l.CODIGO_SERVICO, descricao: l.DESCRICAO || '', codigo_servico_municipio: l.CODIGO_SERVICO_MUNICIPIO || '',
			tributacoes: { qtd: t.length, codigos: t.map((x) => x.codigo), texto: t.length ? t.map((x) => x.codigo).join(', ') : '' },
			...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])),
		};
	});
	return { total, data };
}

/*
 * Onde o item (CODIGO) fica gravado e onde o código de tributação (ID) fica gravado. As tabelas que o banco não tem
 * são ignoradas. Tipos de serviço e serviços guardam o item pelo texto (CODIGO_SERVICO).
 */
const USOS_ITEM = () => [
	{ nome: 'nota(s) fiscal(is)', sql: `SELECT COUNT(*) n FROM ${PRI()}.cad_nf WHERE ITEM_SERVICO = :id` },
	{ nome: 'espelho(s) de nota', sql: `SELECT COUNT(*) n FROM ${PRI()}.cad_nf_espelho WHERE ITEM_SERVICO = :id` },
	{ nome: 'orçamento(s)', sql: `SELECT COUNT(*) n FROM ${PRI()}.cad_orca WHERE ITEM_SERVICO = :id` },
	{ nome: 'ordem(ns) de faturamento', sql: `SELECT COUNT(*) n FROM ${PRI()}.ordens_fatur WHERE ITEM_SERVICO = :id` },
	{ nome: 'nota(s) de ordem de faturamento', sql: `SELECT COUNT(*) n FROM ${PRI()}.ordem_faturamento_nota_fiscal WHERE ITEM_SERVICO = :id` },
	{ nome: 'pré-nota(s) de serviço', sql: `SELECT COUNT(*) n FROM ${PRI()}.prenota_servico WHERE ITEM_SERVICO = :id` },
	{ nome: 'contrato(s) de administração', sql: `SELECT COUNT(*) n FROM ${PRI()}.contrato_adm WHERE ITEM_SERVICO = :id` },
	{ nome: 'regra(s) de ISS', sql: `SELECT COUNT(*) n FROM ${PUB()}.regras_issqn WHERE ITEM_LISTA_SERVICO = :id` },
	{ nome: 'regra(s) de IBS e CBS', sql: `SELECT COUNT(DISTINCT REGRA_IBSCBS_ID) n FROM ${PRI()}.itens_regra_ibscbs WHERE TIPO = 'I' AND ITEM_ID = :id` },
	{ nome: 'tipo(s) de serviço', sql: `SELECT COUNT(*) n FROM ${PUB()}.tipos_serv WHERE LPAD(TRIM(COD_LISTA), 5, '0') = :item` },
	{ nome: 'serviço(s)', sql: `SELECT COUNT(*) n FROM ${PUB()}.cad_serv WHERE TRIM(CODIGO_LISTA_SERVICO) = :item` },
];
const USOS_TRIBUTACAO = () => [
	{ nome: 'regra(s) de ISS', tabela: `${PUB()}.regras_issqn` },
	{ nome: 'nota(s) fiscal(is)', tabela: `${PRI()}.cad_nf` },
	{ nome: 'espelho(s) de nota', tabela: `${PRI()}.cad_nf_espelho` },
	{ nome: 'orçamento(s)', tabela: `${PRI()}.cad_orca` },
	{ nome: 'ordem(ns) de faturamento', tabela: `${PRI()}.ordens_fatur` },
	{ nome: 'pré-nota(s) de serviço', tabela: `${PRI()}.prenota_servico` },
	{ nome: 'contrato(s) de administração', tabela: `${PRI()}.contrato_adm` },
];

async function contar(sql, valores, tr) {
	try {
		const [l] = await b.consultar(sql, valores, tr);
		return Number(l && l.n) || 0;
	} catch (e) {
		if (TABELA_AUSENTE.includes(codigoDoErro(e))) return 0;
		throw e;
	}
}

/** Onde o item é usado: ['12 nota(s) fiscal(is)', ...]. */
async function usosDoItem(id, item, tr = null) {
	const usos = [];
	for (const u of USOS_ITEM()) {
		const n = await contar(u.sql, { id, item }, tr);
		if (n) usos.push(`${n.toLocaleString('pt-BR')} ${u.nome}`);
	}
	return usos;
}

/** Onde cada código de tributação é usado: Map id → ['2 regra(s) de ISS', ...]. */
async function usosDasTributacoes(ids, tr = null) {
	const mapa = new Map();
	if (!ids.length) return mapa;
	for (const u of USOS_TRIBUTACAO()) {
		let linhas;
		try {
			linhas = await b.consultar(`SELECT TRIBUTACAO_MUNICIPIO_ID AS id, COUNT(*) AS n FROM ${u.tabela} WHERE TRIBUTACAO_MUNICIPIO_ID IN (:ids) GROUP BY TRIBUTACAO_MUNICIPIO_ID`, { ids }, tr);
		} catch (e) {
			if (TABELA_AUSENTE.includes(codigoDoErro(e))) continue;
			throw e;
		}
		for (const l of linhas) mapa.set(Number(l.id), [...(mapa.get(Number(l.id)) || []), `${Number(l.n).toLocaleString('pt-BR')} ${u.nome}`]);
	}
	return mapa;
}

/** Item gravado: colunas + códigos de tributação. null se não existe. `travar` = FOR UPDATE (alteração). */
async function bruta(id, tr = null, { travar = false } = {}) {
	if (travar) await b.consultar(`SELECT CODIGO FROM ${PUB()}.lista_servicos WHERE CODIGO = :id FOR UPDATE`, { id: Number(id) || 0 }, tr);
	const [c] = await b.consultar(`SELECT * FROM ${await fonte(tr)} l WHERE l.CODIGO = :id`, { id: Number(id) || 0 }, tr);
	if (!c) return null;
	return { colunas: { ...c, CODIGO_SERVICO: String(c.CODIGO_SERVICO || '').trim() }, tributacoes: (await tributacoesDos([Number(c.CODIGO)], tr)).get(Number(c.CODIGO)) };
}

/** Item completo no formato da tela (o mesmo que o POST/PUT recebe), com os usos do item e de cada código de tributação. */
async function ler(id, tr = null) {
	const g = await bruta(id, tr);
	if (!g) return null;
	const c = g.colunas;
	const e = await estrutura(tr);
	const usosTrib = await usosDasTributacoes(g.tributacoes.map((x) => x.id), tr);
	return {
		codigo: Number(c.CODIGO), codigo_servico: c.CODIGO_SERVICO, descricao: c.DESCRICAO || '', codigo_servico_municipio: c.CODIGO_SERVICO_MUNICIPIO || '',
		tributacoes: g.tributacoes.map((x) => ({ ...x, usos: usosTrib.get(x.id) || [] })),
		usos: await usosDoItem(Number(c.CODIGO), c.CODIGO_SERVICO, tr),
		indisponiveis: [...(e.municipio ? [] : ['codigo_servico_municipio']), ...(e.tributacao ? [] : ['tributacoes'])],
	};
}

/** Item com o mesmo código da LC 116 (outro que não `id`). */
async function mesmoCodigo(codigoServico, id, tr) {
	const [l] = await b.consultar(`SELECT CODIGO AS codigo, DESCRICAO AS descricao FROM ${PUB()}.lista_servicos WHERE TRIM(CODIGO_SERVICO) = :c AND CODIGO <> :id LIMIT 1`,
		{ c: codigoServico, id: Number(id) || 0 }, tr);
	return l || null;
}

module.exports = { LIMITE_LISTA, estrutura, fonte, condicoes, listar, tributacoesDos, usosDoItem, usosDasTributacoes, bruta, ler, mesmoCodigo, USOS_ITEM };
