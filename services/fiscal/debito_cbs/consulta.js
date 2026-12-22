const b = require('../dfe/banco');
const filiais = require('../../../utils/filiais_usuario');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const { exigir, ErroDebito, PRI, PUB } = require('./estrutura');
const cat = require('./catalogo');
const { SITUACOES, DIVERGENTES, NAO_PENDENTES, MODELOS, FINALIDADES, ORIGENS, rotuloOrigem, TOLERANCIA } = require('./regras');
const { r2, soDigitos } = require('./leitura');

/*
 * Leitura dos débitos: listagem, totais (com o resumo por período de apuração), prévia e justificativa. O usuário só vê
 * os documentos das empresas liberadas; o documento que só a Receita informou e não é de uma filial só aparece para
 * quem tem todas as empresas.
 */

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const ehData = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v || '');
const formatarDoc = (d) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : d);
const ORIGENS_XML = { NOTA_LANCADA: 'XML do documento emitido', SEM_XML: 'Sem XML' };

/** Mês atual, quando a tela não manda o período. */
function periodo(q, hoje = new Date()) {
	const p = (n) => String(n).padStart(2, '0');
	const mes = `${hoje.getFullYear()}-${p(hoje.getMonth() + 1)}`;
	const fim = new Date(hoje.getFullYear(), hoje.getMonth() + 1, 0).getDate();
	return { de: ehData(q.de) ? q.de : `${mes}-01`, ate: ehData(q.ate) ? q.ate : `${mes}-${p(fim)}` };
}

/** Condição das empresas liberadas. Quem tem todas também vê o documento sem empresa (só da Receita). */
async function condicaoFiliais(req, coluna = 'D.FILIAL') {
	const lista = await filiais.permitidas(req);
	if (lista === null) return '';
	if (!lista.length) return ' AND 1 = 0';
	const [t] = await b.consultar(`SELECT COUNT(*) n FROM ${PRI}.empresas WHERE FILIAL NOT IN (:lista)`, { lista });
	return Number(t.n) === 0 ? ` AND (${coluna} IS NULL OR ${coluna} IN (${lista.join(',')}))` : ` AND ${coluna} IN (${lista.join(',')})`;
}

async function condicoes(req, q, e = null) {
	const x = cat.expressoes();
	const { de, ate } = periodo(q);
	const where = ['D.EMISSAO BETWEEN :de AND :ate', `1 = 1${await condicaoFiliais(req)}`];
	const repl = { de, ate };
	if (Number(q.empresa) > 0) { where.push('D.FILIAL = :empresa'); repl.empresa = Number(q.empresa); }
	const s = String(q.situacao || '');
	if (s === 'PENDENTES') where.push(`${x.pendente} = 'S'`);
	else if (s === 'DIVERGENTES') { where.push(`${x.situacao} IN (:situacoes)`); repl.situacoes = DIVERGENTES; }
	else if (s === 'JUSTIFICADOS') where.push(`${x.justificado} = 'S'`);
	else if (SITUACOES[s]) { where.push(`${x.situacao} = :situacao`); repl.situacao = s; }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const ou = [`D.DESTINATARIO_NOME LIKE :t${i}`, `D.NUMERO LIKE :t${i}`, `D.CHAVE LIKE :t${i}`];
		const d = soDigitos(p);
		if (d.length >= 3) { repl[`d${i}`] = `%${d}%`; ou.push(`D.DESTINATARIO_DOC LIKE :d${i}`, `D.CHAVE LIKE :d${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(e), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => b.escape(v)));
	}
	return { where: where.join(' AND '), repl, x };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		const sql = pedida && cat.ordenacoes()[pedida.campo];
		if (sql) return `${sql} ${direcao}, D.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, D.ID ${direcao}`;
	} catch (erro) { /* ordem inválida: a padrão */ }
	return 'D.EMISSAO DESC, D.ID DESC';
}

const CAMPOS = (x, e = null) => `D.ID, D.FILIAL, D.NOTA, D.CTE, D.ORIGEM_LINHA, D.CHAVE, D.MODELO, D.NUMERO, D.SERIE, D.DESTINATARIO_DOC, ${x.destinatario} DESTINATARIO, D.FINALIDADE,
	DATE_FORMAT(D.EMISSAO, '%Y-%m-%d') EMISSAO, D.VALOR, D.CANCELADO, D.ORIGEM_XML, D.TEM_IBSCBS, D.DESTACADO_CBS, D.SAX_CBS, D.JUSTIFICATIVA,
	TRIM(EM.NOME_REDUZ) EMPRESA_NOME, DATE_FORMAT(O.PERIODO, '%Y-%m') PERIODO, O.DOCUMENTO_ID INFORMADO, O.AJUSTES, ${x.apurado} APURADO, ${x.extinto} EXTINTO, ${x.suspenso} SUSPENSO,
	${x.inexigivel} INEXIGIVEL, ${x.pgtoAntecipado} PGTO_ANTECIPADO, ${x.saldo} SALDO, ${x.excedente} EXCEDENTE, ${x.diferenca} DIFERENCA, ${x.situacao} SITUACAO, ${x.justificado} JUSTIFICADO, ${x.pendente} PENDENTE
	${e && e.pagamentos ? `, IF(D.CHAVE IS NULL, NULL, (SELECT CONCAT(SUM(RI.TOTAL), '|', DATE_FORMAT(MAX(RP.DATA_ARRECADACAO), '%Y-%m-%d'), '|', MIN(RP.NUMERO_DARF), '|',
		MAX(RP.SITUACAO = 'CLIENTE_RECEBER_ABERTO')) ${x.recolhidos})) RECOLHIDO` : ''}`;

/** "valor|data|número|aberto" do recolhimento pelo cliente: { valor, data, numero_darf, receber_aberto } ou null. */
function recolhido(texto) {
	if (!texto) return null;
	const [valor, data, numero, aberto] = String(texto).split('|');
	return { valor: r2(valor), data: data || null, numero_darf: numero || '', receber_aberto: aberto === '1' };
}

const rotuloModelo = (m) => MODELOS[Number(m)] || (m ? `Modelo ${m}` : '');

function montar(l) {
	const informado = l.INFORMADO !== null;
	const receita = (v) => (informado ? r2(v) : null);
	const ajustes = String(l.AJUSTES || '').split(',').filter(Boolean).map(Number);
	return {
		id: Number(l.ID), empresa: l.FILIAL === null ? null : Number(l.FILIAL), empresa_nome: l.FILIAL === null ? '' : `${String(l.FILIAL).padStart(2, '0')} - ${l.EMPRESA_NOME || ''}`,
		nota: Number(l.NOTA) || null, cte: Number(l.CTE) || null, origem_linha: l.ORIGEM_LINHA, chave: l.CHAVE || '', modelo: l.MODELO || '', modelo_rotulo: rotuloModelo(l.MODELO),
		numero: l.NUMERO || '', serie: l.SERIE || '', destinatario: l.DESTINATARIO || '', destinatario_doc: formatarDoc(l.DESTINATARIO_DOC || ''), finalidade: l.FINALIDADE,
		finalidade_rotulo: FINALIDADES[l.FINALIDADE] || '', emissao: l.EMISSAO, valor: r2(l.VALOR), cancelado: l.CANCELADO === 'S', origem_xml: l.ORIGEM_XML, origem_xml_rotulo: ORIGENS_XML[l.ORIGEM_XML] || '',
		tem_ibscbs: l.TEM_IBSCBS === 'S', destacado: r2(l.DESTACADO_CBS), sax: l.SAX_CBS === null ? null : r2(l.SAX_CBS), informado, periodo: l.PERIODO,
		apurado: receita(l.APURADO), extinto: receita(l.EXTINTO), suspenso: receita(l.SUSPENSO), inexigivel: receita(l.INEXIGIVEL), pgto_antecipado: receita(l.PGTO_ANTECIPADO), saldo: receita(l.SALDO),
		excedente: receita(l.EXCEDENTE), diferenca: informado && l.ORIGEM_LINHA === 'SAX' ? r2(l.DIFERENCA) : null, ajustes, ajustes_rotulo: ajustes.map(rotuloOrigem).join('; '),
		situacao: l.SITUACAO, situacao_rotulo: SITUACOES[l.SITUACAO] || '', justificado: l.JUSTIFICADO === 'S', justificativa: l.JUSTIFICADO === 'S' ? l.JUSTIFICATIVA || '' : '', pendente: l.PENDENTE === 'S',
		recolhido_cliente: recolhido(l.RECOLHIDO),
	};
}

/** Listagem: { total, totais, periodos, data }. extras: colunas escolhidas com SQL. */
async function listar(req, q = {}, { extras = [] } = {}) {
	const e = await exigir();
	const c = await condicoes(req, q, e);
	const from = cat.origem();
	if (String(q.somente_total) === '1') {
		const [n] = await b.consultar(`SELECT COUNT(*) total ${from} WHERE ${c.where}`, c.repl);
		return { total: Number(n.total) };
	}
	// Faixa do topo da tela: totais e períodos sem as linhas
	if (String(q.somente_resumo) === '1') return { ...(await totais(from, c)), periodos: await porPeriodo(from, c) };
	const catalogo = cat.colunas(e);
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const [resumo, periodos, linhas] = await Promise.all([
		totais(from, c),
		porPeriodo(from, c),
		b.consultar(`SELECT ${CAMPOS(c.x, e)} ${extras.map((k) => `, ${catalogo[k].sql} AS col_${k}`).join('')} ${from} WHERE ${c.where}
			ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, c.repl),
	]);
	return { ...resumo, periodos, data: linhas.map((l) => ({ ...montar(l), ...Object.fromEntries(extras.map((k) => [`col_${k}`, l[`col_${k}`]])) })) };
}

async function totais(from, { where, repl, x }) {
	const linhas = await b.consultar(`SELECT T.SITUACAO, COUNT(*) QTD, SUM(IF(T.CANCELADO = 'S', 0, T.DESTACADO)) DESTACADO, SUM(T.APURADO) APURADO, SUM(T.EXTINTO) EXTINTO, SUM(T.SALDO) SALDO,
			SUM(T.SUSPENSO) SUSPENSO, SUM(T.INEXIGIVEL) INEXIGIVEL, SUM(T.PENDENTE = 'S') PENDENTES, SUM(T.JUSTIFICADO = 'S') JUSTIFICADOS, SUM(T.SAX_DIFERENTE = 'S') SAX_DIFERENTE
		FROM (SELECT D.CANCELADO, ${x.situacao} SITUACAO, D.DESTACADO_CBS DESTACADO, ${x.apurado} APURADO, ${x.extinto} EXTINTO, ${x.saldo} SALDO, ${x.suspenso} SUSPENSO, ${x.inexigivel} INEXIGIVEL,
			${x.pendente} PENDENTE, ${x.justificado} JUSTIFICADO, ${x.saxDiferente} SAX_DIFERENTE ${from} WHERE ${where}) T GROUP BY T.SITUACAO`, repl);
	const soma = (col) => r2(linhas.reduce((s, l) => s + Number(l[col]), 0));
	const situacoes = Object.fromEntries(linhas.map((l) => [l.SITUACAO, { quantidade: Number(l.QTD) }]));
	return {
		total: soma('QTD'),
		totais: {
			destacado: soma('DESTACADO'), apurado: soma('APURADO'), extinto: soma('EXTINTO'), saldo: soma('SALDO'), suspenso: soma('SUSPENSO'), inexigivel: soma('INEXIGIVEL'), situacoes,
			divergentes: DIVERGENTES.reduce((s, k) => s + (situacoes[k] ? situacoes[k].quantidade : 0), 0), pendentes: soma('PENDENTES'), justificados: soma('JUSTIFICADOS'),
			sem_xml: situacoes.SEM_XML ? situacoes.SEM_XML.quantidade : 0, sax_diferente: soma('SAX_DIFERENTE'),
		},
	};
}

/** Resumo por período de apuração (somas das posições da Receita dos documentos do filtro). */
async function porPeriodo(from, { where, repl }) {
	const linhas = await b.consultar(`SELECT DATE_FORMAT(P.PERIODO, '%Y-%m') PERIODO, SUM(P.APURADO) APURADO, SUM(P.EXTINTO) EXTINTO, SUM(P.SUSPENSO) SUSPENSO, SUM(P.INEXIGIVEL) INEXIGIVEL,
			SUM(P.PGTO_ANTECIPADO) PGTO_ANTECIPADO, SUM(P.SALDO_DEVEDOR) SALDO, COUNT(DISTINCT P.DOCUMENTO_ID) DOCUMENTOS
		${from} JOIN ${PRI}.debito_cbs_oficial P ON P.DOCUMENTO_ID = D.ID WHERE ${where} GROUP BY P.PERIODO ORDER BY P.PERIODO`, repl);
	return linhas.map((l) => ({
		periodo: l.PERIODO, apurado: r2(l.APURADO), extinto: r2(l.EXTINTO), suspenso: r2(l.SUSPENSO), inexigivel: r2(l.INEXIGIVEL), pgto_antecipado: r2(l.PGTO_ANTECIPADO), saldo: r2(l.SALDO), documentos: Number(l.DOCUMENTOS),
	}));
}

/** Documentos por id, só os que o usuário pode ver, na ordem pedida. */
async function lerDocumentos(req, ids) {
	const e = await exigir();
	const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))].slice(0, 500);
	if (!lista.length) return [];
	const linhas = await b.consultar(`SELECT ${CAMPOS(cat.expressoes(), e)} ${cat.origem()} WHERE D.ID IN (:lista)${await condicaoFiliais(req)}`, { lista });
	const porId = new Map(linhas.map((l) => [Number(l.ID), montar(l)]));
	return lista.map((id) => porId.get(id)).filter(Boolean);
}

async function lerDocumento(req, id) {
	const [d] = await lerDocumentos(req, [id]);
	if (!d) throw new ErroDebito(404, 'Documento não encontrado (ou de uma empresa que não está liberada para você).');
	return d;
}

/** Avisos da prévia, em frases para o usuário. */
function avisos(d) {
	const a = [];
	const r = (v) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
	if (d.situacao === 'SEM_XML') a.push(d.chave ? 'O XML autorizado deste documento não está no MaestriaTech. Sem ele a CBS não é conferida.' : 'Documento sem chave de acesso e sem XML. A CBS não é conferida aqui.');
	if (d.situacao === 'VALOR_DIFERENTE') a.push(`A Receita apurou ${r(d.apurado)} e o XML tem ${r(d.destacado)} de CBS.`);
	if (d.situacao === 'INCONSISTENCIA') a.push(`A Receita não processou ${r(d.excedente)} deste documento por inconsistência com o documento vinculado. Confira o documento e, se preciso, procure o contador.`);
	if (d.situacao === 'CANCELADA_COM_DEBITO') a.push(`O documento está cancelado no MaestriaTech, mas a Receita ainda cobra ${r(d.saldo)}. Confira se o cancelamento foi autorizado (evento na SEFAZ ou na prefeitura).`);
	if (d.situacao === 'FALTA_NA_RECEITA') a.push('A Receita não listou este documento no período já consultado. Confira se ele está autorizado.');
	if (d.situacao === 'NAO_EMITIDA_SAX') a.push('A Receita cobra este documento, mas ele não foi emitido pelo MaestriaTech. Confira se ele foi emitido por outro sistema ou se o CNPJ da empresa foi usado indevidamente.');
	if (d.situacao === 'AJUSTE_RECEITA') a.push('Ajuste feito pela Receita (devolução, recusa, cancelamento ou perecimento). Ele aparece para conferência e não é divergência.');
	if (d.situacao === 'NAO_CONSULTADO') a.push('Nenhuma busca na Receita cobre a data deste documento ainda.');
	if (d.suspenso) a.push(`${r(d.suspenso)} estão com a exigibilidade suspensa.`);
	if (d.inexigivel) a.push(`${r(d.inexigivel)} são inexigíveis.`);
	if (d.sax !== null && d.origem_xml !== 'SEM_XML' && Math.abs(d.sax - d.destacado) > TOLERANCIA) a.push(`Os itens da nota no MaestriaTech somam ${r(d.sax)} de CBS e o XML tem ${r(d.destacado)}. A conferência usa o XML.`);
	const rc = d.recolhido_cliente;
	if (rc) {
		const quando = rc.data ? ` em ${rc.data.split('-').reverse().join('/')}` : '';
		a.push(`O cliente recolheu ${r(rc.valor)} da CBS desta nota direto à Receita${quando}${rc.numero_darf ? ` (DARF ${String(rc.numero_darf).replace(/^(\d{2})(\d{2})(\d{5})(\d{7})(\d)$/, '$1.$2.$3.$4-$5')})` : ''}.${rc.receber_aberto ? ' O título a receber da nota está em aberto sem o desconto desse valor: dê o desconto no título.' : ''}`);
	}
	return a;
}

async function detalhe(req, id) {
	const d = await lerDocumento(req, id);
	const [[extra], oficial, historico] = await Promise.all([
		b.consultar(`SELECT DATE_FORMAT(D.JUSTIFICADO_EM, '%Y-%m-%d %H:%i:%s') EM, TRIM(V.NOME) POR, D.JUSTIFICADO, D.JUSTIFICATIVA, D.JUSTIFICADO_SITUACAO
			FROM ${PRI}.debito_cbs_documento D LEFT JOIN ${PUB}.cad_vend V ON V.CODIGO = D.JUSTIFICADO_POR WHERE D.ID = :id`, { id: d.id }),
		b.consultar(`SELECT O.*, DATE_FORMAT(O.PERIODO, '%Y-%m') PERIODO_MES, DATE_FORMAT(O.ATUALIZACAO, '%Y-%m-%d %H:%i:%s') ATUALIZADO FROM ${PRI}.debito_cbs_oficial O WHERE O.DOCUMENTO_ID = :id ORDER BY O.PERIODO, O.ORIGEM`, { id: d.id }),
		b.consultar(`SELECT H.*, DATE_FORMAT(H.PERIODO, '%Y-%m') PERIODO_MES, DATE_FORMAT(H.ATUALIZACAO, '%Y-%m-%d %H:%i:%s') ATUALIZADO, DATE_FORMAT(H.GRAVADO_EM, '%Y-%m-%d %H:%i:%s') GRAVADO
			FROM ${PRI}.debito_cbs_historico H WHERE H.DOCUMENTO_ID = :id ORDER BY H.ID DESC LIMIT 50`, { id: d.id }),
	]);
	const valores = (o) => ({
		apurado: r2(o.APURADO), extinto: r2(o.EXTINTO), suspenso: r2(o.SUSPENSO), inexigivel: r2(o.INEXIGIVEL), pgto_antecipado: r2(o.PGTO_ANTECIPADO), saldo: r2(o.SALDO_DEVEDOR), excedente: r2(o.EXCEDENTE),
	});
	const origemDe = (c) => ({ origem: Number(c), origem_rotulo: rotuloOrigem(c), origem_oficial: ORIGENS[Number(c)] ? ORIGENS[Number(c)][0] : '' });
	return {
		...d, avisos: avisos(d),
		justificativa_anterior: extra.JUSTIFICADO === 'S' && !d.justificado ? { texto: extra.JUSTIFICATIVA || '', situacao: SITUACOES[extra.JUSTIFICADO_SITUACAO] || extra.JUSTIFICADO_SITUACAO || '' } : null,
		justificado_por: d.justificado ? extra.POR || '' : '', justificado_em: d.justificado ? extra.EM : null,
		oficial: oficial.map((o) => ({ periodo: o.PERIODO_MES, ...origemDe(o.ORIGEM), atualizacao: o.ATUALIZADO, ...valores(o) })),
		historico: historico.map((h) => ({ periodo: h.PERIODO_MES, ...origemDe(h.ORIGEM), atualizacao: h.ATUALIZADO, gravado_em: h.GRAVADO, ...valores(h) })),
	};
}

/** Justifica (texto) ou desfaz (texto vazio) a divergência dos documentos. Devolve os de antes para a auditoria. */
async function justificar(req, ids, justificar, texto) {
	const docs = await lerDocumentos(req, ids);
	if (!docs.length) throw new ErroDebito(404, 'Nenhum documento encontrado para justificar.');
	const motivo = String(texto || '').trim();
	if (justificar && motivo.length < 5) throw new ErroDebito(422, 'Informe a justificativa (pelo menos 5 letras).');
	if (motivo.length > 255) throw new ErroDebito(422, 'A justificativa pode ter até 255 letras.');
	if (justificar) {
		const semDivergencia = docs.filter((d) => NAO_PENDENTES.includes(d.situacao));
		if (semDivergencia.length === docs.length) throw new ErroDebito(422, 'Os documentos escolhidos não têm divergência para justificar.');
		const lista = docs.filter((d) => !NAO_PENDENTES.includes(d.situacao));
		for (const d of lista) {
			await b.executar(`UPDATE ${PRI}.debito_cbs_documento SET JUSTIFICADO = 'S', JUSTIFICADO_SITUACAO = :situacao, JUSTIFICATIVA = :motivo, JUSTIFICADO_POR = :usuario, JUSTIFICADO_EM = NOW() WHERE ID = :id`,
				{ situacao: d.situacao, motivo, usuario: Number(req.userId) || null, id: d.id });
		}
		return { mudam: lista, ignorados: semDivergencia.length, motivo };
	}
	const mudam = docs.filter((d) => d.justificado);
	if (mudam.length) {
		await b.executar(`UPDATE ${PRI}.debito_cbs_documento SET JUSTIFICADO = 'N', JUSTIFICADO_SITUACAO = NULL, JUSTIFICATIVA = NULL, JUSTIFICADO_POR = NULL, JUSTIFICADO_EM = NULL WHERE ID IN (:ids)`,
			{ ids: mudam.map((d) => d.id) });
	}
	return { mudam, ignorados: docs.length - mudam.length, motivo: '' };
}

/** Empresas liberadas para o filtro. */
async function empresas(req) {
	await exigir();
	const linhas = await b.consultar(`SELECT FILIAL, TRIM(NOME_REDUZ) NOME, CNPJ FROM ${PRI}.empresas WHERE 1 = 1${await filiais.condicao(req, 'FILIAL')} ORDER BY FILIAL`);
	return linhas.map((l) => ({ filial: Number(l.FILIAL), nome: l.NOME || '', cnpj: soDigitos(l.CNPJ), base: soDigitos(l.CNPJ).slice(0, 8) })).filter((l) => l.base.length === 8);
}

/** Quantos documentos das buscas recentes estão em cada situação de alerta (aviso do sino). */
async function contarSituacoes(ids, situacoes) {
	if (!ids.length) return {};
	const x = cat.expressoes();
	const linhas = await b.consultar(`SELECT T.S, COUNT(*) n FROM (SELECT ${x.situacao} S, ${x.justificado} J ${cat.origem()} WHERE D.ID IN (:ids)) T WHERE T.S IN (:situacoes) AND T.J = 'N' GROUP BY T.S`,
		{ ids, situacoes });
	return Object.fromEntries(linhas.map((l) => [l.S, Number(l.n)]));
}

/** XML autorizado do documento emitido (o mesmo que a conferência usa). Devolve { nome, xml }. */
async function xml(req, id) {
	const d = await lerDocumento(req, id);
	let linhas = [];
	if (d.cte) linhas = await b.consultar(`SELECT XML_CTE x FROM ${PRI}.xml_cte WHERE LIG_ID_CTE = :id AND LENGTH(XML_CTE) > 100 ORDER BY ID DESC`, { id: d.cte });
	else if (d.nota) linhas = await b.consultar(`SELECT ${d.modelo === '91' ? 'XML_NFSE' : 'XML_NFE'} x FROM ${PRI}.xml_fatur WHERE FATUR = :id AND LENGTH(${d.modelo === '91' ? 'XML_NFSE' : 'XML_NFE'}) > 100 ORDER BY CODIGO DESC`, { id: d.nota });
	// xml_cte.LIG_ID_CTE também liga CT-e de compra: só vale o XML com a chave do documento
	const achado = linhas.map((l) => String(l.x || '')).find((x) => d.chave && x.includes(d.chave));
	if (!achado) throw new ErroDebito(404, d.nota || d.cte ? 'O XML autorizado deste documento não está no MaestriaTech.' : 'Este documento só existe na Receita: não há XML no MaestriaTech.');
	return { nome: `${(d.modelo_rotulo || 'documento').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${d.chave}.xml`, xml: achado };
}

module.exports = { listar, detalhe, lerDocumentos, justificar, empresas, periodo, avisos, contarSituacoes, condicaoFiliais, xml };
