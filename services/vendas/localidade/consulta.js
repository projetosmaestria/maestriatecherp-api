const b = require('../../financeiro/baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const db_financeiro = require('../../../databases/sq_financeiro');
const regras = require('./regras');
const cat = require('./catalogo');

/*
 * Leitura das localidades: estrutura do banco (coluna de distância e tabelas de uso), listagem, estados, localidade
 * completa com o uso.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;

// A estrutura muda conforme a versão do banco: confere uma vez por empresa
const estruturas = new Map();
async function estrutura(t = null) {
	const chave = bancoEmpresa.chave();
	if (!estruturas.has(chave)) {
		const p = bancoEmpresa.prefixo();
		const colunas = await b.consultar(`SELECT TABLE_SCHEMA AS s, TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
			WHERE TABLE_SCHEMA IN (:esquemas) AND TABLE_NAME IN (:tabelas)`,
		{ esquemas: [`${p}_publico`, `${p}_principal`], tabelas: ['municipios', ...new Set(cat.USOS().map((u) => u.tabela))] }, t);
		const tem = new Set(colunas.map((x) => `${x.s.replace(`${p}_`, '')}.${x.t}.${x.c}`));
		estruturas.set(chave, {
			distancia: tem.has('publico.municipios.DISTANCIA_KM'),
			// Os bancos antigos têm SINCRONIZADO (integração antiga): ao alterar, volta a 0 como nos outros cadastros
			sincronizado: tem.has('publico.municipios.SINCRONIZADO'),
			usos: cat.USOS().map((u) => ({ ...u, colunas: u.colunas.filter((c) => tem.has(`${u.banco}.${u.tabela}.${c}`)) })).filter((u) => u.colunas.length),
		});
	}
	return estruturas.get(chave);
}

function condicoes(q, est) {
	const where = ['1 = 1'];
	const repl = {};
	if (q.uf) { repl.uf = String(q.uf).toUpperCase(); where.push('e.SIGLA = :uf'); }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => '\\' + c)}%`;
		const ou = [`m.NOME LIKE :t${i}`];
		if (/^\d+$/.test(p)) ou.push(`m.CODIGO_IBGE LIKE :t${i}`);
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(est), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => db_financeiro.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, m.NOME, e.SIGLA`;
	} catch (e) { /* ordem inválida: a do desktop */ }
	return 'e.SIGLA, m.NOME';
}

const basico = (l) => ({
	id: Number(l.ID), nome: l.NOME, uf: l.SIGLA || '', uf_codigo: l.UF, ibge: l.CODIGO_IBGE, localidade: l.CAPITAL_INTERIOR === 'CAPITAL' ? 'CAPITAL' : 'INTERIOR',
	distancia_km: l.DISTANCIA_KM === undefined || l.DISTANCIA_KM === null ? null : Number(l.DISTANCIA_KM), exterior: l.CODIGO_IBGE === regras.IBGE_EXTERIOR,
	ibge_valido: /^\d{7}$/.test(String(l.CODIGO_IBGE)) && (String(l.CODIGO_IBGE).startsWith(String(l.UF)) || l.CODIGO_IBGE === regras.IBGE_EXTERIOR),
});

/** Listagem: { total, data }. */
async function listar(q) {
	const est = await estrutura();
	const cond = condicoes(q, est);
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total ${cat.FROM()} WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1') return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT m.*, e.SIGLA ${cat.FROM()} WHERE ${cond.where} ORDER BY ${ordem(q)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	return { total, data: linhas.map(basico) };
}

/** Estados (para a tela) e o da empresa (o padrão do filtro, como no desktop). */
async function estados() {
	const lista = await b.consultar(`SELECT CODIGO AS codigo, SIGLA AS sigla, TRIM(NOME) AS nome FROM ${cat.PUB()}.estados ORDER BY SIGLA`);
	let padrao = '';
	try {
		const [e] = await b.consultar(`SELECT LEFT(COD_CIDADE_IBGE, 2) AS uf FROM ${cat.PRI()}.empresas WHERE COD_CIDADE_IBGE > 0 ORDER BY FILIAL LIMIT 1`);
		const achado = e && lista.find((x) => x.codigo === String(e.uf));
		padrao = achado ? achado.sigla : '';
	} catch (erro) { /* sem empresas: sem padrão */ }
	return { estados: lista, padrao };
}

async function bruta(id, t = null, { travar = false } = {}) {
	const [l] = await b.consultar(`SELECT m.*, e.SIGLA ${cat.FROM()} WHERE m.ID = :id ${travar ? 'FOR UPDATE' : ''}`, { id: Number(id) || 0 }, t);
	return l || null;
}

/*
 * Onde o código IBGE é usado: os rótulos das tabelas que têm o código. As colunas de IBGE não têm índice: contar levava
 * de 12 a 35 s nos bancos grandes; um EXISTS por coluna, em paralelo, para no primeiro registro (menos de 2 s).
 */
async function uso(ibge) {
	const est = await estrutura();
	const codigo = Number(ibge) || -1;
	const consultas = est.usos.flatMap((u) => u.colunas.map(async (c) => {
		const banco = u.banco === 'principal' ? cat.PRI() : cat.PUB();
		const [r] = await b.consultar(`SELECT EXISTS (SELECT 1 FROM ${banco}.${u.tabela} WHERE ${c} = :codigo) AS usado`, { codigo });
		return Number(r.usado) ? u.rotulo : null;
	}));
	return [...new Set((await Promise.all(consultas)).filter(Boolean))];
}

/** Localidade completa com o uso. null se não existe. */
async function ler(id, t = null) {
	const l = await bruta(id, t);
	if (!l) return null;
	return { ...basico(l), uso: await uso(l.CODIGO_IBGE), tem_distancia: (await estrutura(t)).distancia };
}

/** Todas (para a conferência com o IBGE). */
async function todas(t = null) {
	return b.consultar(`SELECT m.ID, m.NOME, m.CODIGO_IBGE, m.CAPITAL_INTERIOR, e.SIGLA ${cat.FROM()}`, {}, t);
}

module.exports = { LIMITE_LISTA, estrutura, condicoes, listar, estados, bruta, uso, ler, todas, basico };
