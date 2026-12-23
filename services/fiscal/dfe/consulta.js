const b = require('./banco');
const filiais = require('../../../utils/filiais_usuario');
const { compilar, sqlComValores } = require('../../../utils/filtro_avancado');
const { lerDanfe } = require('../../vendas/impressao_faturamento/danfe/leitura');
const { ler: lerXml, primeiro, filho, valor } = require('../../vendas/impressao_faturamento/danfe/xml');
const cat = require('./catalogo');
const constantes = require('./constantes');
const regras = require('./regras');
const configuracao = require('./configuracao');
const distribuicao = require('./distribuicao');
const { motivoParaNaoLancar, SEM_XML } = require('../../compra/documento_recebido/regras');

/*
 * Leitura dos documentos fiscais recebidos (nfe_destinadas, NF-e e CT-e): listagem com filtros, filtro avançado e
 * colunas do usuário, sempre só nas empresas liberadas ao usuário (filiais.condicao); prévia com os eventos, os itens
 * (quando o XML completo já está gravado), os documentos do CT-e e a conferência do fornecedor e dos produtos na mesma
 * ordem do desktop (reaproveitada das Notas Fiscais Qive); XML e DANFE.
 */

class ErroConsulta extends Error {
	constructor(status, mensagem, extra = {}) { super(mensagem); this.status = status; Object.assign(this, extra); }
}

const LIMITE_LISTA = 500;
const LIMITE_EXPORTACAO = 20000;
const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const formatarDoc = (d) => (d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : d);
const dataIso = (v) => {
	if (!v) return null;
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : configuracao.paraBanco(v);
	const t = String(v);
	return t.startsWith('0000') ? null : t;
};
const SITUACAO_DOC = { A: 'Autorizada', C: 'Cancelada', D: 'Denegada' };
const MANIFESTO_FILTROS = ['todas', 'pendentes', '0', '1', '2', '3', '4'];

/** Condições da listagem: empresa(s), tipo, período de emissão, manifestação, busca e filtro avançado. */
async function condicoes(req, q) {
	const where = ['1 = 1'];
	const repl = {};
	where.push(`1 = 1${await filiais.condicao(req, 'n.EMPRESA')}`);
	if (Number(q.empresa) > 0) { where.push('n.EMPRESA = :empresa'); repl.empresa = Number(q.empresa); }
	if (q.tipo === 'NFE' || q.tipo === 'CTE') { where.push('n.TIPO_NFE = :tipo'); repl.tipo = q.tipo; }
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.de || '')) { where.push('n.DATA_EMISSAO >= :de'); repl.de = q.de; }
	if (/^\d{4}-\d{2}-\d{2}$/.test(q.ate || '')) { where.push('n.DATA_EMISSAO <= :ate'); repl.ate = q.ate; }
	const m = MANIFESTO_FILTROS.includes(String(q.manifesto)) ? String(q.manifesto) : 'todas';
	if (m === 'pendentes') where.push("((n.SITUACAO_MANIFESTO = 0 OR (n.TIPO_NFE = 'NFE' AND n.SITUACAO_MANIFESTO = 2)) AND IFNULL(n.SITUACAO_NFE, 'A') NOT IN ('C', 'D'))");
	else if (m !== 'todas') { where.push('n.SITUACAO_MANIFESTO = :manifesto'); repl.manifesto = Number(m); }
	String(q.texto || '').trim().split(/\s+/).filter(Boolean).slice(0, 10).forEach((p, i) => {
		repl[`t${i}`] = `%${p.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
		const ou = [`n.NOME LIKE :t${i}`, `n.CHAVE_NFE LIKE :t${i}`, `n.NUMERO_CTE LIKE :t${i}`];
		const d = soDigitos(p);
		if (d.length >= 3) { repl[`d${i}`] = `%${d}%`; ou.push(`n.CNPJ LIKE :d${i}`, `n.CHAVE_NFE LIKE :d${i}`); }
		where.push(`(${ou.join(' OR ')})`);
	});
	if (q.avancado) {
		const compilado = compilar(q.avancado, cat.campos(), { permitido: () => true });
		if (compilado.sql) where.push(sqlComValores(compilado, (v) => b.escape(v)));
	}
	return { where: where.join(' AND '), repl };
}

function ordem(q, extras) {
	try {
		const pedida = JSON.parse(q.ordem || '[]')[0];
		const direcao = pedida && String(pedida.ordem).toLowerCase() === 'asc' ? 'ASC' : 'DESC';
		if (pedida && cat.ORDENACOES[pedida.campo]) return `${cat.ORDENACOES[pedida.campo]} ${direcao}, n.ID ${direcao}`;
		if (pedida && extras.includes(pedida.campo)) return `col_${pedida.campo} ${direcao}, n.ID ${direcao}`;
	} catch (e) { /* ordem inválida: a padrão */ }
	return 'n.DATA_EMISSAO DESC, n.ID DESC';
}

const CAMPOS_LISTA = () => `n.ID, n.EMPRESA, n.CHAVE_NFE, n.CNPJ, n.NOME, n.IE, n.DATA_EMISSAO, n.ENT_SAI, n.VALOR_NFE, n.SITUACAO_NFE, n.NSU, n.PROTOCOLO,
	n.SITUACAO_MANIFESTO, n.DATA_CONSULTA, n.NOTA_FISCAL_CTE_ID, n.IMPORTOU_XML, n.TIPO_NFE, n.NUMERO_CTE, n.CNPJ_REMETENTE, n.CNPJ_DESTINATARIO,
	n.CNPJ_EXPEDIDOR, n.CNPJ_RECEBEDOR, n.BASE_ICMS, n.VALOR_ICMS, n.ALIQ_ICMS, n.CST, n.DATA_AUTORIZACAO, n.AVISOS_PRAZO,
	TRIM(e.NOME_REDUZ) AS EMPRESA_NOME, ${cat.SQL.nota_lancada()} AS NOTA_LANCADA, ${cat.SQL.xml_completo()} AS XML_COMPLETO, ${cat.SQL.tem_xml()} AS TEM_XML,
	(SELECT GROUP_CONCAT(x.TIPO) FROM ${cat.PRI()}.dfe_documento_xml x WHERE x.NFE_DESTINADAS_ID = n.ID) AS XML_GRAVADO`;

const MOTIVO_SEM_XML = 'O XML deste documento não está gravado no MaestriaTech (documentos buscados pelo MaestriaTech desktop ficam com o XML no desktop).';
const MOTIVO_SEM_DANFE = 'O DANFE precisa do XML completo da nota. Baixe o XML completo antes (ele exige a ciência ou a confirmação da operação).';

/** Motivo de cada manifestação não valer para o documento ({ ciencia: '', ... }; '' = pode), pelas mesmas regras da API. */
function bloqueios(d, agora = new Date()) {
	return Object.fromEntries([...Object.entries(constantes.EVENTOS_NFE), ...Object.entries(constantes.EVENTOS_CTE)]
		.filter(([ev]) => (d.tipo === 'CTE') === Boolean(constantes.EVENTOS_CTE[ev]))
		.map(([ev, def]) => [def.chave, regras.motivoBloqueio(d, Number(ev), agora)]));
}

/** O que cada manifestação permite para o documento ({ ciencia: true, ... }). */
function permitidos(d, agora = new Date()) {
	return Object.fromEntries(Object.entries(bloqueios(d, agora)).map(([chave, motivo]) => [chave, !motivo]));
}

/** Motivo de a entrada (NF-e) ou o frete (CT-e) não poder ser lançado a partir do documento ('' = pode). */
function motivoSemLancar(reg, temXml) {
	if (reg.nota_lancada) return reg.tipo === 'CTE' ? 'O CT-e já foi lançado.' : 'A NF-e já foi lançada.';
	return motivoParaNaoLancar(reg) || (temXml ? '' : SEM_XML[reg.tipo]);
}

/** Linha do banco → registro da tela. confs: Map(filial → configuração) para os prazos. */
function montar(l, confs = new Map(), agora = new Date()) {
	const tipo = l.TIPO_NFE === 'CTE' ? 'CTE' : 'NFE';
	const sit = Number(l.SITUACAO_MANIFESTO) || 0;
	const situacao = ['A', 'C', 'D'].includes(l.SITUACAO_NFE) ? l.SITUACAO_NFE : 'A';
	const reg = {
		id: Number(l.ID), empresa: Number(l.EMPRESA), empresa_nome: `${String(l.EMPRESA).padStart(2, '0')} - ${l.EMPRESA_NOME || ''}`, tipo, chave: l.CHAVE_NFE,
		numero: tipo === 'CTE' ? (l.NUMERO_CTE || String(l.CHAVE_NFE || '').slice(25, 34).replace(/^0+/, '')) : String(l.CHAVE_NFE || '').slice(25, 34).replace(/^0+/, ''),
		serie: String(l.CHAVE_NFE || '').slice(22, 25).replace(/^0+(?=\d)/, ''),
		emitente: l.NOME || '', emitente_doc: formatarDoc(soDigitos(l.CNPJ)), ie: l.IE || '', emissao: dataIso(l.DATA_EMISSAO) ? String(dataIso(l.DATA_EMISSAO)).slice(0, 10) : null,
		autorizacao: dataIso(l.DATA_AUTORIZACAO), data_consulta: dataIso(l.DATA_CONSULTA), entrada_saida: l.ENT_SAI || '', valor: Number(l.VALOR_NFE) || 0, situacao, situacao_rotulo: SITUACAO_DOC[situacao],
		situacao_manifesto: sit, manifesto_rotulo: tipo === 'CTE' ? (constantes.SITUACOES_CTE[sit] || constantes.SITUACOES[sit]) : constantes.SITUACOES[sit],
		nsu: String(l.NSU || ''), protocolo: String(l.PROTOCOLO || ''), nota_lancada: Number(l.NOTA_LANCADA) || null,
		cte_remetente: l.CNPJ_REMETENTE ? formatarDoc(soDigitos(l.CNPJ_REMETENTE)) : '', cte_destinatario: l.CNPJ_DESTINATARIO ? formatarDoc(soDigitos(l.CNPJ_DESTINATARIO)) : '',
		cte_valor_icms: l.VALOR_ICMS === null || l.VALOR_ICMS === undefined ? null : Number(l.VALOR_ICMS),
	};
	const conf = confs.get(reg.empresa);
	reg.xml_completo = l.XML_COMPLETO === 'S';
	// XML que o SAX Web tem para baixar (completo ou o resumo) e o DANFE (NF-e com o XML completo gravado pela web)
	const gravados = String(l.XML_GRAVADO || '').split(',');
	reg.xml_baixavel = gravados.includes('COMPLETO') || gravados.includes('RESUMO');
	reg.danfe_disponivel = tipo === 'NFE' && gravados.includes('COMPLETO');
	reg.empresa_web = !!conf && conf.processadoPor === 'WEB' && !conf.qiveAtiva;
	reg.motivo_sem_xml = reg.xml_baixavel ? '' : MOTIVO_SEM_XML;
	reg.motivo_sem_danfe = reg.danfe_disponivel || tipo !== 'NFE' ? '' : (reg.empresa_web ? MOTIVO_SEM_DANFE : MOTIVO_SEM_XML);
	reg.motivo_sem_lancar = motivoSemLancar(reg, l.TEM_XML === 'S');
	reg.prazos = regras.prazos({ tipo, situacao_manifesto: sit, situacao, autorizacao: l.DATA_AUTORIZACAO, data_consulta: l.DATA_CONSULTA, emissao: l.DATA_EMISSAO },
		confs.get(reg.empresa) || {}, agora);
	reg.bloqueios = bloqueios(reg, agora);
	reg.permitido = Object.fromEntries(Object.entries(reg.bloqueios).map(([chave, motivo]) => [chave, !motivo]));
	return reg;
}

async function configuracoes() {
	const mapa = new Map();
	(await configuracao.listar()).forEach((c) => mapa.set(c.filial, c));
	return mapa;
}

/** Listagem: { total, total_valor, data }. extras: colunas escolhidas com SQL. */
async function listar(req, q = {}, { extras = [] } = {}) {
	if (!await configuracao.bancoAtualizado()) throw new ErroConsulta(409, configuracao.SEM_SCRIPT);
	const cond = await condicoes(req, q);
	const catalogo = cat.colunas();
	const [contagem] = await b.consultar(`SELECT COUNT(*) AS total, IFNULL(SUM(n.VALOR_NFE), 0) AS soma FROM ${cat.PRI()}.nfe_destinadas n WHERE ${cond.where}`, cond.repl);
	const total = Number(contagem.total);
	if (q.somente_total === '1' || q.somente_total === 1) return { total };
	const pedido = q.limit === undefined ? 100 : parseInt(q.limit, 10);
	const limite = pedido > 0 ? Math.min(pedido, LIMITE_LISTA) : LIMITE_EXPORTACAO;
	const linhas = await b.consultar(`SELECT ${CAMPOS_LISTA()} ${extras.map((c) => `, ${catalogo[c].sql} AS col_${c}`).join('')}
		FROM ${cat.PRI()}.nfe_destinadas n LEFT JOIN ${cat.PRI()}.empresas e ON e.FILIAL = n.EMPRESA
		WHERE ${cond.where} ORDER BY ${ordem(q, extras)} LIMIT ${limite} OFFSET ${Math.max(parseInt(q.offset, 10) || 0, 0)}`, cond.repl);
	const confs = await configuracoes();
	return {
		total, total_valor: Math.round(Number(contagem.soma) * 100) / 100,
		data: linhas.map((l) => ({ ...montar(l, confs), ...Object.fromEntries(extras.map((c) => [`col_${c}`, l[`col_${c}`]])) })),
	};
}

/** Documentos por id (só das empresas liberadas). Devolve a lista na ordem pedida (os que faltam ficam de fora). */
async function lerDocumentos(req, ids) {
	const lista = [...new Set((ids || []).map(Number).filter((n) => n > 0))].slice(0, 500);
	if (!lista.length) return [];
	const linhas = await b.consultar(`SELECT ${CAMPOS_LISTA()} FROM ${cat.PRI()}.nfe_destinadas n LEFT JOIN ${cat.PRI()}.empresas e ON e.FILIAL = n.EMPRESA
		WHERE n.ID IN (:ids)${await filiais.condicao(req, 'n.EMPRESA')}`, { ids: lista });
	const confs = await configuracoes();
	const porId = new Map(linhas.map((l) => [Number(l.ID), montar(l, confs)]));
	return lista.map((id) => porId.get(id)).filter(Boolean);
}

async function lerDocumento(req, id) {
	const [d] = await lerDocumentos(req, [id]);
	if (!d) throw new ErroConsulta(404, 'Documento não encontrado (ou de uma empresa que não está liberada para você).');
	return d;
}

async function eventos(id) {
	const linhas = await b.consultar(`SELECT e.ID, e.EVENTO, e.STATUS, e.DESCR_EVENTO, e.MSG_RETORNO, e.DATA_EVENTO, e.DATA_HORA_EVENTO, e.PROTOCOLO, e.JUSTIFICATIVA,
		e.ORIGEM, TRIM(v.NOME) AS USUARIO FROM ${cat.PRI()}.eve_manifesto e LEFT JOIN ${cat.PUB()}.cad_vend v ON v.CODIGO = e.USUARIO_ID
		WHERE e.ID_NFE_DESTINADAS = :id ORDER BY e.ID`, { id });
	return linhas.map((l) => {
		const def = constantes.EVENTOS_NFE[l.EVENTO] || constantes.EVENTOS_CTE[l.EVENTO];
		return {
			evento: Number(l.EVENTO), rotulo: def ? def.rotulo : (l.DESCR_EVENTO || String(l.EVENTO)), cstat: Number(l.STATUS) || null, mensagem: l.MSG_RETORNO || '',
			quando: dataIso(l.DATA_HORA_EVENTO) || (dataIso(l.DATA_EVENTO) ? String(dataIso(l.DATA_EVENTO)).slice(0, 10) : null), protocolo: l.PROTOCOLO && String(l.PROTOCOLO) !== '0' ? String(l.PROTOCOLO) : '',
			justificativa: l.JUSTIFICATIVA || '', origem: l.ORIGEM === 'WEB' ? 'MaestriaTech' : l.ORIGEM === 'SEFAZ' ? 'Distribuição DF-e' : 'MaestriaTech desktop', usuario: l.USUARIO || '',
		};
	});
}

async function nota(codigo) {
	if (!codigo) return null;
	const [l] = await b.consultar(`SELECT nf.CODIGO, nf.NUMERO_NF, COALESCE(TRIM(s.NOME), nf.SERIE) AS SERIE, nf.FILIAL FROM ${cat.PRI()}.cad_nf nf
		LEFT JOIN ${cat.PRI()}.series s ON s.CODIGO = nf.SERIE WHERE nf.CODIGO = :c`, { c: codigo });
	return l ? { codigo: Number(l.CODIGO), numero: l.NUMERO_NF, serie: l.SERIE, empresa: Number(l.FILIAL) } : null;
}

/** Resumo do CT-e a partir do XML (prévia). */
function resumoCte(xml) {
	const raiz = lerXml(xml);
	const inf = primeiro(raiz, 'infCte');
	if (!inf) return null;
	const pessoa = (no) => (no ? { nome: valor(no, 'xNome'), doc: formatarDoc(soDigitos(valor(no, 'CNPJ') || valor(no, 'CPF'))) } : null);
	const ide = filho(inf, 'ide');
	return {
		numero: valor(ide, 'nCT'), serie: valor(ide, 'serie'), cfop: valor(ide, 'CFOP'), natureza: valor(ide, 'natOp'),
		inicio: `${valor(ide, 'xMunIni')}/${valor(ide, 'UFIni')}`, fim: `${valor(ide, 'xMunFim')}/${valor(ide, 'UFFim')}`,
		remetente: pessoa(filho(inf, 'rem')), destinatario: pessoa(filho(inf, 'dest')), expedidor: pessoa(filho(inf, 'exped')), recebedor: pessoa(filho(inf, 'receb')),
		valor_prestacao: Number(valor(filho(inf, 'vPrest'), 'vTPrest')) || 0, valor_carga: Number(valor(primeiro(inf, 'infCarga'), 'vCarga')) || 0,
		produto: valor(primeiro(inf, 'infCarga'), 'proPred'),
	};
}

/**
 * Prévia do documento: dados, prazos, eventos, o que pode ser feito, itens e conferência (NF-e com XML completo),
 * dados do CT-e e documentos transportados.
 */
async function detalhe(req, id) {
	const d = await lerDocumento(req, id);
	const c = await configuracao.ler(d.empresa);
	const [evs, xml, lancada] = await Promise.all([eventos(d.id), distribuicao.xmlGravado(d.id, 'COMPLETO'), nota(d.nota_lancada)]);
	const r = {
		...d, eventos: evs, xml_completo: !!xml, nota: lancada,
		empresa_web: !!c && c.processadoPor === 'WEB' && !c.qiveAtiva, motivo_desktop: c && c.processadoPor !== 'WEB' ? 'Empresa processada pelo MaestriaTech desktop: manifeste e baixe o XML por lá.' : (c && c.qiveAtiva ? configuracao.motivosDesktop(c)[0] : ''),
		permitido: permitidos(d),
		itens: [], fornecedor: null, pendencias: [], cte: null, documentos_cte: [],
	};
	if (d.tipo === 'CTE') {
		const docs = await b.consultar(`SELECT CHAVE FROM ${cat.PRI()}.cte_destinadas_documentos WHERE CTE_DESTINADA_ID = :id ORDER BY ID`, { id: d.id });
		r.documentos_cte = docs.map((x) => x.CHAVE);
		if (xml) { try { r.cte = resumoCte(xml); } catch (e) { r.cte = null; } }
		return r;
	}
	const qive = require('../../vendas/notas_qive/consulta');
	const fornecedores = await qive.fornecedoresPorDoc([soDigitos(d.emitente_doc)]);
	r.fornecedor = fornecedores[soDigitos(d.emitente_doc)] || null;
	if (!r.fornecedor) r.pendencias.push(`O emitente (${d.emitente_doc}) não está cadastrado como fornecedor no SAX.`);
	if (xml) {
		try {
			r.itens = await qive.conferirProdutos(xml, r.fornecedor && r.fornecedor.codigo);
			const sem = r.itens.filter((p) => !p.cadastrado).length;
			if (sem) r.pendencias.push(`${sem} produto${sem === 1 ? '' : 's'} sem cadastro no SAX.`);
		} catch (e) {
			r.pendencias.push(`O XML desta nota não pôde ser lido (${e.message}).`);
		}
	} else r.pendencias.push('Os itens e a conferência dos produtos aparecem depois que o XML completo for baixado.');
	return r;
}

/** XML completo para baixar (sem baixar da SEFAZ: só o que já está gravado). */
async function xmlParaBaixar(req, id) {
	const d = await lerDocumento(req, id);
	const xml = await distribuicao.xmlGravado(d.id, 'COMPLETO');
	if (xml) return { chave: d.chave, tipo: d.tipo, xml, completo: true };
	const resumo = await distribuicao.xmlGravado(d.id, 'RESUMO');
	if (resumo) return { chave: d.chave, tipo: d.tipo, xml: resumo, completo: false };
	throw new ErroConsulta(404, MOTIVO_SEM_XML);
}

/** DANFE em PDF (NF-e com o XML completo). */
async function danfe(req, id) {
	const d = await lerDocumento(req, id);
	if (d.tipo !== 'NFE') throw new ErroConsulta(422, 'O DANFE é só da NF-e. O DACTE do CT-e ainda não existe no MaestriaTech: baixe o XML.');
	const xml = await distribuicao.xmlGravado(d.id, 'COMPLETO');
	if (!xml) throw new ErroConsulta(409, MOTIVO_SEM_DANFE);
	try { lerDanfe(xml); } catch (e) { throw new ErroConsulta(422, `O XML desta nota não pôde ser lido (${e.message}).`); }
	const qive = require('../../vendas/notas_qive/consulta');
	return { chave: d.chave, pdf: await qive.pdfDoDanfe(d.chave, xml) };
}

module.exports = { permitidos, bloqueios, listar, lerDocumentos, lerDocumento, detalhe, xmlParaBaixar, danfe, eventos, montar, condicoes, ErroConsulta, SITUACAO_DOC, LIMITE_LISTA };
