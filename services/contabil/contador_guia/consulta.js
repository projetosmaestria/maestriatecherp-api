const b = require('../../fiscal/dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const filiais = require('../../../utils/filiais_usuario');
const { compilar, sqlComValores, ErroFiltro } = require('../../../utils/filtro_avancado');
const competenciaFiltros = require('../../../controllers/contabil/competencia_filtros');
const regras = require('./regras');

/*
 * Guias e impostos: consultas. O contador vê se a guia foi recebida, gerada ou paga; o código do título e os dados do
 * contas a pagar só vão para quem é da empresa.
 */

const { ErroGuia, texto, r2 } = regras;
const filtros = () => require('../../../controllers/contabil/contador_guia_filtros');
const PRI = () => bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const curinga = (t) => `%${t.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
const mesValido = (v) => /^\d{4}-(0[1-9]|1[0-2])$/.test(texto(v));
const semTabela = (e) => /doesn't exist|ER_NO_SUCH_TABLE/i.test(e.message);
const DIA = (c) => `DATE_FORMAT(${c}, '%Y-%m-%d')`;

const SELECT = () => `g.ID codigo, g.FILIAL filial, ${filtros().SQL.EMPRESA} empresa, g.TIPO tipo, g.DESCRICAO descricao, ${DIA('g.COMPETENCIA')} competencia, ${DIA('g.VENCIMENTO')} vencimento, g.VALOR valor,
	g.CODIGO_BARRAS codigo_barras, g.OBSERVACAO observacao, g.SITUACAO gravada, ${filtros().SQL.SITUACAO} situacao, g.MOTIVO motivo, g.SUBSTITUI_ID substitui, g.PAGAR_ID pagar, p.CODIGO titulo, p.DOCUMENTO titulo_documento,
	IF(p.DATA_PGTO > '1900-01-01', ${DIA('p.DATA_PGTO')}, NULL) data_pagamento, TRIM(u.NOME) enviada_por, DATE_FORMAT(g.DATA_INCLUSAO, '%Y-%m-%d %H:%i') enviada_em`;
const FROM = () => `FROM ${PRI()}.contador_guia g ${filtros().SQL.JUNCOES()}`;

const ORDEM = () => {
	const S = filtros().SQL;
	return {
		guia: S.GUIA, competencia: 'g.COMPETENCIA', empresa: S.EMPRESA, vencimento: 'g.VENCIMENTO', valor: 'g.VALOR', situacao: `FIELD(${S.SITUACAO}, 'RECEBIDA', 'GERADA', 'PAGA', 'SUBSTITUIDA', 'CANCELADA')`,
		pagamento: 'p.DATA_PGTO', envio: 'g.DATA_INCLUSAO', enviado_por: 'u.NOME', observacao: 'g.OBSERVACAO', codigo: 'g.ID',
	};
};
const PADRAO = 'g.VENCIMENTO DESC, g.ID DESC';
function ordenacao(pedida) {
	try {
		const [o] = JSON.parse(pedida || '[]');
		const colunas = ORDEM();
		if (o && Object.prototype.hasOwnProperty.call(colunas, o.campo)) return `${colunas[o.campo]} ${String(o.ordem).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}, ${PADRAO}`;
	} catch (e) { /* ordem inválida: usa a padrão */ }
	return PADRAO;
}
const pagina = (q) => { const l = q.limit === undefined ? 50 : parseInt(q.limit, 10); return l > 0 ? ` LIMIT ${Math.min(l, 1000)} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}` : ''; };

function formatar(req, l, hoje = regras.hojeSP()) {
	const aberta = ['RECEBIDA', 'GERADA'].includes(l.situacao);
	const g = {
		codigo: n(l.codigo), filial: n(l.filial), empresa: l.empresa || '', tipo: l.tipo, tipo_nome: regras.TIPOS[l.tipo], descricao: l.descricao || '', nome: regras.nomeGuia(l), competencia: l.competencia.slice(0, 7), vencimento: l.vencimento,
		valor: r2(l.valor), linha_digitavel: regras.linhaDigitavel(l.codigo_barras), observacao: l.observacao || '', situacao: l.situacao, situacao_nome: regras.SITUACOES[l.situacao], motivo: l.motivo || '',
		faltam: aberta ? Math.round((Date.parse(`${l.vencimento}T00:00:00Z`) - Date.parse(`${hoje}T00:00:00Z`)) / 86400000) : null, data_pagamento: l.situacao === 'PAGA' ? l.data_pagamento : null,
		substitui: n(l.substitui) || null, enviada_por: l.enviada_por || '', enviada_em: l.enviada_em,
	};
	if (!req.contador) g.titulo = n(l.titulo) ? { codigo: n(l.titulo), documento: texto(l.titulo_documento) } : null;
	return g;
}

async function listar(req, q = {}) {
	const f = filtros();
	const where = [`1 = 1${await filiais.condicao(req, 'g.FILIAL')}`];
	const repl = {};
	if (n(q.filial) > 0) { where.push('g.FILIAL = :filial'); repl.filial = n(q.filial); }
	if (regras.TIPOS[texto(q.tipo)]) { where.push('g.TIPO = :tipo'); repl.tipo = texto(q.tipo); }
	const situacao = texto(q.situacao);
	if (situacao === 'A_PAGAR') where.push(`${f.SQL.SITUACAO} IN ('RECEBIDA', 'GERADA')`);
	else if (regras.SITUACOES[situacao]) { where.push(`${f.SQL.SITUACAO} = :situacao`); repl.situacao = situacao; }
	if (mesValido(q.mes_inicial)) { where.push('g.COMPETENCIA >= :de'); repl.de = `${q.mes_inicial}-01`; }
	if (mesValido(q.mes_final)) { where.push('g.COMPETENCIA <= :ate'); repl.ate = `${q.mes_final}-01`; }
	if (texto(q.texto)) { where.push(`(${f.SQL.GUIA} LIKE :busca OR g.OBSERVACAO LIKE :busca OR ${f.SQL.EMPRESA} LIKE :busca)`); repl.busca = curinga(texto(q.texto)); }
	if (q.avancado) {
		try {
			const c = compilar(q.avancado, f.campos(), { permitido: await f.permitido(req) });
			if (c.sql) where.push(`(${sqlComValores(c, (v) => b.escape(v))})`);
		} catch (e) {
			if (e instanceof ErroFiltro) throw new ErroGuia(422, e.message);
			throw e;
		}
	}
	const onde = `${FROM()} WHERE ${where.join(' AND ')}`;
	const [t] = await b.consultar(`SELECT COUNT(*) total, COALESCE(SUM(IF(g.SITUACAO = 'ATIVA', g.VALOR, 0)), 0) valor ${onde}`, repl);
	if (String(q.somente_total) === '1') return { total: n(t.total) };
	const linhas = await b.consultar(`SELECT ${SELECT()} ${onde} ORDER BY ${ordenacao(q.ordem)}${pagina(q)}`, repl);
	return { total: n(t.total), totais: { valor: r2(t.valor) }, data: linhas.map((l) => formatar(req, l)) };
}

const naoAchou = () => new ErroGuia(404, 'Guia não encontrada ou de empresa não liberada para você.');

/** Linha da guia, com a situação; com a transação `t`, trava antes a guia e o título dela. */
async function lerLinha(req, id, t = null) {
	if (t) {
		const [g] = await b.consultar(`SELECT PAGAR_ID pagar FROM ${PRI()}.contador_guia WHERE ID = :id FOR UPDATE`, { id: n(id) }, t);
		if (g && g.pagar) await b.consultar(`SELECT CODIGO FROM ${bancoEmpresa.banco('financeiro')}.ct_pagar WHERE CODIGO = :c FOR UPDATE`, { c: g.pagar }, t);
	}
	const [l] = n(id) > 0 ? await b.consultar(`SELECT ${SELECT()} ${FROM()} WHERE g.ID = :id`, { id: n(id) }, t) : [];
	if (!l || !(await filiais.liberada(req, n(l.filial)))) throw naoAchou();
	return l;
}

async function ler(req, id) {
	const l = await lerLinha(req, id);
	const [[arquivo], [nova]] = await Promise.all([
		b.consultar(`SELECT NOME nome, TAMANHO tamanho FROM ${PRI()}.contador_arquivo WHERE GUIA_ID = :id ORDER BY ID DESC LIMIT 1`, { id: n(id) }),
		b.consultar(`SELECT ID id FROM ${PRI()}.contador_guia WHERE SUBSTITUI_ID = :id ORDER BY ID DESC LIMIT 1`, { id: n(id) }),
	]);
	return { ...formatar(req, l), arquivo: arquivo ? { nome: arquivo.nome, tamanho: n(arquivo.tamanho) } : null, substituida_por: nova ? n(nova.id) : null };
}

async function arquivo(req, id) {
	await lerLinha(req, id);
	const [a] = await b.consultar(`SELECT NOME nome, ARQUIVO conteudo FROM ${PRI()}.contador_arquivo WHERE GUIA_ID = :id ORDER BY ID DESC LIMIT 1`, { id: n(id) });
	if (!a) throw new ErroGuia(404, 'Esta guia não tem arquivo.');
	return { nome: a.nome, mime: 'application/pdf', conteudo: Buffer.from(a.conteudo) };
}

async function opcoes(req) {
	const { lista } = filtros();
	return { empresas: await competenciaFiltros.empresas(req), tipos: lista(regras.TIPOS), situacoes: lista(regras.SITUACOES), limite: regras.LIMITE };
}

/** Guias ativas do mês, para os prazos da tela inicial: { tipo: { quantidade, codigo, situacao, situacao_nome } }, com a menos adiantada. */
async function doMes({ filial, mes }) {
	const linhas = await b.consultar(`SELECT g.ID codigo, g.TIPO tipo, ${filtros().SQL.SITUACAO} situacao ${FROM()} WHERE g.FILIAL = :filial AND g.COMPETENCIA = :mes AND g.SITUACAO = 'ATIVA'`, { filial, mes: `${mes}-01` })
		.catch((e) => { if (semTabela(e)) return []; throw e; });
	const ordem = Object.keys(regras.SITUACOES);
	const r = {};
	for (const l of linhas) {
		const atual = r[l.tipo];
		if (!atual || ordem.indexOf(l.situacao) < ordem.indexOf(atual.situacao)) r[l.tipo] = { codigo: n(l.codigo), situacao: l.situacao, situacao_nome: regras.SITUACOES[l.situacao] };
		r[l.tipo].quantidade = ((atual && atual.quantidade) || 0) + 1;
	}
	return r;
}

module.exports = { listar, ler, lerLinha, arquivo, opcoes, doMes, FROM, SELECT, semTabela };
