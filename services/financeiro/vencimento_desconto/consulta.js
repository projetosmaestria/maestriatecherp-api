const b = require('../baixa/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const helper = require('../../../utils/helper.util');
const colunasGrid = require('../../../utils/colunas_grid');
const db_financeiro = require('../../../databases/sq_financeiro');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const cat = require('./catalogo');
const { ErroVencDesc, codigoReal } = require('./regras');

/*
 * Leituras do cadastro de vencimentos/descontos (VencDesc.pas e CadVencDesc.pas do desktop): listagem com os códigos
 * nos sistemas de folha (a sub-grid do desktop, aqui junto de cada linha), um evento com os códigos, os conflitos
 * (código ligado a outro evento no mesmo sistema) e o uso nos holerites.
 */

const LIMITE_EXPORTACAO = 20000;
const SEM_TABELA = 'O banco desta empresa não tem o cadastro de vencimentos/descontos. Atualize o banco pelo MaestriaTech desktop e tente de novo.';
const SEPARA_CAMPO = '\u0001';
const SEPARA_ITEM = '\u0002';

const n = (v) => Number(v) || 0;
const pk = (v) => helper.verificarCodificarPk(n(v));
const escaparLike = (p) => p.replace(/[\\%_]/g, (c) => '\\' + c);

// Tabelas que mudam entre versões do banco (lidas uma vez por empresa)
const estruturaCache = bancoEmpresa.porEmpresa(() => ({}));
async function estrutura(t = null) {
	const cache = estruturaCache();
	if (!cache.pronta) {
		const existe = async (tabela) => (await b.consultar(`SHOW TABLES FROM ${b.FIN()} LIKE '${tabela}'`, {}, t)).length > 0;
		const [tabela, itens, sistemas, holerites] = await Promise.all(
			['cad_venc_desc', 'itens_planilhaholerit', 'sistema_folha', 'itens_holerite'].map(existe));
		Object.assign(cache, { tabela, itens: itens && sistemas, holerites, pronta: true });
	}
	if (!cache.tabela) throw new ErroVencDesc('sem_tabela', SEM_TABELA);
	return cache;
}

/** Busca rápida (como o desktop): todas as palavras na descrição, ou o código, a referência ou o código num sistema. */
function condicaoTexto(texto, repl, est) {
	const palavras = String(texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10);
	if (!palavras.length) return null;
	const partes = palavras.map((p, i) => {
		repl[`palavra${i}`] = `%${escaparLike(p)}%`;
		return `v.DESCRICAO LIKE :palavra${i}`;
	});
	const ou = [`(${partes.join(' AND ')})`];
	if (palavras.length === 1) {
		repl.textoExato = palavras[0];
		ou.push('v.REFERENCIA = :textoExato');
		if (est.itens) ou.push(`EXISTS (SELECT 1 FROM ${b.FIN()}.itens_planilhaholerit i WHERE i.VENC_DESC_ID = v.CODIGO AND i.CODIGO = :textoExato)`);
		const codigo = codigoReal(palavras[0]);
		if (codigo > 0) { repl.codigoTexto = codigo; ou.push('v.CODIGO = :codigoTexto'); }
	}
	return `(${ou.join(' OR ')})`;
}

function condicaoAvancada(avancado, est) {
	try {
		const compilado = compilar(avancado, cat.campos(est), { permitido: () => true });
		return compilado.sql ? sqlComValores(compilado, (v) => db_financeiro.escape(v)) : null;
	} catch (erro) {
		if (erro instanceof ErroFiltro) throw new ErroVencDesc('invalido', erro.message, { erros: [erro.message] });
		throw erro;
	}
}

function ordenacao(ordemPedida, extras) {
	try {
		const pedida = JSON.parse(ordemPedida || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, v.CODIGO ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, v.DESCRICAO ASC`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	// Como o desktop: pela descrição
	return 'v.DESCRICAO ASC, v.CODIGO ASC';
}

const CAMPOS = `v.CODIGO codigo, IFNULL(v.DESCRICAO, '') descricao, IFNULL(v.REFERENCIA, '') referencia, ${cat.TIPO} tipo`;
const formatar = (l) => ({ ...l, codigo: pk(l.codigo), descricao: l.descricao || '', referencia: l.referencia || '', tipo: l.tipo === 'D' ? 'D' : 'V' });

/** Códigos nos sistemas de folha dos eventos, agrupados pelo código real do evento. */
async function referenciasDe(codigos, est, t = null) {
	const porEvento = new Map(codigos.map((c) => [c, []]));
	if (!est.itens || !codigos.length) return porEvento;
	const linhas = await b.consultar(`SELECT i.VENC_DESC_ID evento, i.CODIGO codigo, i.DESCRICAO descricao, i.SISTEMA_FOLHA_ID sistema,
			IFNULL(s.DESCRICAO, '') sistema_nome,
			(SELECT GROUP_CONCAT(CONCAT(o.VENC_DESC_ID, '${SEPARA_CAMPO}', IFNULL(ov.DESCRICAO, '')) ORDER BY o.VENC_DESC_ID SEPARATOR '${SEPARA_ITEM}')
				FROM ${b.FIN()}.itens_planilhaholerit o LEFT JOIN ${b.FIN()}.cad_venc_desc ov ON ov.CODIGO = o.VENC_DESC_ID
				WHERE o.CODIGO = i.CODIGO AND o.SISTEMA_FOLHA_ID = i.SISTEMA_FOLHA_ID AND o.VENC_DESC_ID <> i.VENC_DESC_ID) outros
		FROM ${b.FIN()}.itens_planilhaholerit i LEFT JOIN ${b.FIN()}.sistema_folha s ON s.ID = i.SISTEMA_FOLHA_ID
		WHERE i.VENC_DESC_ID IN (:codigos) ORDER BY s.DESCRICAO, i.CODIGO, i.ID`, { codigos }, t);
	for (const l of linhas) {
		const outros = l.outros ? String(l.outros).split(SEPARA_ITEM).map((o) => {
			const [codigo, descricao] = o.split(SEPARA_CAMPO);
			return { codigo: pk(codigo), descricao: descricao || '' };
		}) : [];
		const lista = porEvento.get(n(l.evento));
		if (lista) {
			lista.push({
				codigo: String(l.codigo || '').trim(), descricao: String(l.descricao || '').trim(),
				sistema: pk(l.sistema), sistema_nome: String(l.sistema_nome || '').trim(), outros,
			});
		}
	}
	return porEvento;
}

/** Listagem: { total, data, resumo: { vencimentos, descontos } } (texto, tipo, avancado, colunas, ordem, offset, limit). */
async function listar(q = {}) {
	const est = await estrutura();
	const repl = {};
	const base = [condicaoTexto(q.texto, repl, est), q.avancado ? condicaoAvancada(q.avancado, est) : null].filter(Boolean);
	const condicaoBase = base.length ? `WHERE ${base.join(' AND ')}` : '';
	const [contagem] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(${cat.TIPO} = 'D'), 0) descontos
		${cat.FROM()} ${condicaoBase}`, repl);
	const resumo = { vencimentos: n(contagem.total) - n(contagem.descontos), descontos: n(contagem.descontos) };

	// O tipo (segmento da tela) não entra no resumo, para os números do segmento não sumirem ao escolher um
	const tipo = ['V', 'D'].includes(q.tipo) ? q.tipo : '';
	const where = tipo ? [...base, `${cat.TIPO} = '${tipo}'`] : base;
	const condicao = where.length ? `WHERE ${where.join(' AND ')}` : '';
	const total = tipo ? resumo[tipo === 'D' ? 'descontos' : 'vencimentos'] : n(contagem.total);
	if (q.somente_total === '1') return { total };

	const catalogo = cat.colunas(est);
	const extras = q.colunas ? colunasGrid.colunasValidas(catalogo, q.colunas).filter((c) => catalogo[c].sql) : [];
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_EXPORTACAO) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${CAMPOS}${extras.map((c) => `, ${catalogo[c].sql} col_${c}`).join('')}
		${cat.FROM()} ${condicao} ORDER BY ${ordenacao(q.ordem, extras)}
		LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, repl);
	const referencias = await referenciasDe(linhas.map((l) => n(l.codigo)), est);
	return {
		total,
		resumo,
		data: linhas.map((l) => {
			const r = { ...formatar(l), referencias: referencias.get(n(l.codigo)) || [] };
			for (const c of extras) {
				if (r[`col_${c}`] !== null && catalogo[c].tipo === 'contagem') r[`col_${c}`] = n(r[`col_${c}`]);
			}
			return r;
		}),
	};
}

/** Evento com os códigos nos sistemas e o uso nos holerites, ou null. */
async function ler(codigo, t = null) {
	const est = await estrutura(t);
	const [l] = await b.consultar(`SELECT ${CAMPOS}, ${cat.HOLERITES(est)} holerites ${cat.FROM()} WHERE v.CODIGO = :codigo`, { codigo: n(codigo) }, t);
	if (!l) return null;
	const referencias = await referenciasDe([n(l.codigo)], est, t);
	return { ...formatar(l), holerites: n(l.holerites), referencias: referencias.get(n(l.codigo)) || [] };
}

async function lerOuFalhar(codigo, t = null) {
	const evento = await ler(codigo, t);
	if (!evento) throw new ErroVencDesc('nao_encontrado', `Vencimento/desconto ${pk(codigo)} não encontrado.`);
	return evento;
}

/** Sistemas de folha para o filtro avançado (código real, que o filtro compara direto no SQL). */
async function opcoesSistema() {
	const est = await estrutura();
	if (!est.itens) return [];
	const linhas = await b.consultar(`SELECT ID valor, IFNULL(DESCRICAO, '') texto FROM ${b.FIN()}.sistema_folha ORDER BY DESCRICAO, ID`);
	return linhas.map((s) => ({ valor: n(s.valor), texto: String(s.texto).trim() || `Sistema ${s.valor}` }));
}

module.exports = { LIMITE_EXPORTACAO, estrutura, condicaoTexto, ordenacao, referenciasDe, listar, ler, lerOuFalhar, opcoesSistema };
