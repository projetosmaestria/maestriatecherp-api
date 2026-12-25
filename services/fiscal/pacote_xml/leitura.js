const zlib = require('zlib');
const b = require('../dfe/banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const consulta = require('../../vendas/exportacao_lote/consulta');
const { MODELOS_NOTA } = require('../../vendas/exportacao_lote/tabelas');
const regras = require('./regras');

/*
 * Leituras do pacote mensal de XML (só SELECT). As listas vêm sem os XML; eles são lidos em lotes de LOTE documentos, para
 * o mês inteiro não ficar na memória.
 * ctx: { visivelNotas (condição de cad_nf "N"), completa (o usuário vê todas as notas da empresa) }.
 */

const LOTE = 200;
const PRI = () => bancoEmpresa.banco('principal');
const n = (v) => Number(v) || 0;
const t = (v) => String(v ?? '').trim();
const DATA = (c) => `DATE_FORMAT(NULLIF(${c}, '0000-00-00'), '%Y-%m-%d')`;
const semEstrutura = (e) => /doesn't exist|Unknown column|ER_NO_SUCH_TABLE/i.test(e.message);

/** Tabela ou coluna que o banco ainda não tem = nada gravado. */
async function opcional(sql, repl) {
	try { return await b.consultar(sql, repl); } catch (e) {
		if (semEstrutura(e)) return [];
		throw e;
	}
}

async function empresa(filial) {
	const [e] = await b.consultar(`SELECT FILIAL filial, TRIM(COALESCE(NULLIF(TRIM(NOME_FANTASIA), ''), RAZAO_SOCIAL)) nome, TRIM(RAZAO_SOCIAL) razao, TRIM(CNPJ) cnpj, TRIM(EMA_CON) email_contador
		FROM ${PRI()}.empresas WHERE FILIAL = :filial`, { filial });
	return e ? { ...e, filial: n(e.filial) } : null;
}

const documento = (l, origem, modelo, situacoes, extra = {}) => ({
	origem, id: n(l.id), modelo, tipo: regras.nomeModelo(modelo), serie: n(l.serie), serie_nome: t(l.serie_nome), numero: n(l.numero), chave: t(l.chave), emissao: l.emissao || '',
	participante: t(l.participante), valor: n(l.valor), autorizado: situacoes.some((s) => ['A', 'C', 'D', 'E'].includes(s)),
	classe: regras.classificar({ modelo, cancelada: l.cancelada, situacoes }), ...extra,
});

const SELECT_NOTA = () => `SELECT ${consulta.SELECT_NOTA()}, N.SITUACAO_NFE AS snfe, N.SITUACAO_NFSE AS snfse ${consulta.FROM_NOTA()}`;
const daNota = (l, origem) => documento({ ...l, participante: l.destinatario_nome, valor: l.total }, origem, t(l.modelo), [t(l.snfe), t(l.snfse)]);

/** Documentos próprios emitidos no mês: notas, CT-e e MDF-e. */
async function proprios({ filial, de, ate }, ctx) {
	const repl = { filial, de, ate, modelos: MODELOS_NOTA };
	const [notas, ctes, mdfes] = await Promise.all([
		b.consultar(`${SELECT_NOTA()} WHERE N.FILIAL = :filial AND S.ORIGEM = 'P' AND S.MODELO IN (:modelos) AND N.DATA_EMISSAO BETWEEN :de AND :ate${ctx.visivelNotas || ''}
			ORDER BY S.MODELO, S.NOME, N.NUMERO_NF, N.CODIGO`, repl),
		opcional(`SELECT N.ID_CTE id, N.LIG_ID_SERIE serie, TRIM(S.NOME) serie_nome, N.NUMERO_CTE numero, N.CHAVE_CTE chave, ${DATA('N.DATA_EMISSAO')} emissao, N.TOTAL_PRESTACAO_SERVICO valor,
			N.SITUACAO_CTE situacao, N.CANCELADA cancelada, C.NOME participante FROM ${PRI()}.cad_cte N JOIN ${PRI()}.series S ON S.CODIGO = N.LIG_ID_SERIE
			LEFT JOIN ${bancoEmpresa.banco('publico')}.cad_clie C ON C.CODIGO = N.LIG_ID_TOMADOR
			WHERE N.LIG_ID_FILIAL = :filial AND S.ORIGEM = 'P' AND N.DATA_EMISSAO BETWEEN :de AND :ate ORDER BY S.NOME, N.NUMERO_CTE`, repl),
		opcional(`SELECT N.codigo id, N.serie serie, TRIM(S.NOME) serie_nome, N.numero_mdfe numero, N.chave_mdfe chave, ${DATA('N.data_emissao')} emissao, 0 valor,
			N.situacao_mdfe situacao, N.CANCELADA cancelada, '' participante FROM ${PRI()}.cad_mdfe N LEFT JOIN ${PRI()}.series S ON S.CODIGO = N.serie
			WHERE N.codigo <> 0 AND N.filial = :filial AND N.data_emissao BETWEEN :de AND :ate ORDER BY S.NOME, N.numero_mdfe`, repl),
	]);
	return [...notas.map((l) => daNota(l, 'EMITIDO')), ...ctes.map((l) => documento(l, 'EMITIDO', '57', [t(l.situacao)])), ...mdfes.map((l) => documento(l, 'EMITIDO', '58', [t(l.situacao)]))];
}

const porId = (linhas, campo) => new Map(linhas.map((l) => [n(l[campo]), l]));

async function xmlsNotas(ids) {
	return porId(ids.length ? await b.consultar(`SELECT FATUR id, XML_NFE, XML_PED_CANC, XML_CARTA, XML_NFSE, XML_NFSE_CANCELADA, XML_CFE, XML_CFE_CANCELADO
		FROM ${PRI()}.xml_fatur WHERE FATUR IN (:ids) ORDER BY CODIGO`, { ids }) : [], 'id');
}

/** xml_cte.LIG_ID_CTE guarda cad_cte.ID_CTE (próprio) ou cad_nf.CODIGO (terceiro): os códigos podem coincidir e a chave decide. */
async function xmlsCte(docs) {
	const ids = docs.map((d) => d.id);
	const linhas = ids.length ? await opcional(`SELECT LIG_ID_CTE id, XML_CTE xml, XML_CARTA carta FROM ${PRI()}.xml_cte WHERE LIG_ID_CTE IN (:ids) ORDER BY ID`, { ids }) : [];
	return new Map(docs.map((d) => {
		const minhas = linhas.filter((l) => n(l.id) === d.id);
		const achar = (campo) => minhas.map((l) => regras.xmlDe(l[campo])).filter((x) => x && (d.chave.length !== 44 || x.includes(d.chave))).pop() || '';
		return [d.id, { xml: achar('xml'), carta: achar('carta') }];
	}));
}

/** XML de um lote de documentos próprios: Map(documento → { xml, nfse, cancelamento, carta }). */
async function xmlsProprios(lote) {
	const doModelo = (...m) => lote.filter((d) => m.includes(d.modelo));
	const ids = (l) => l.map((d) => d.id);
	const deNota = lote.filter((d) => !['57', '58', '62'].includes(d.modelo));
	const [notas, ctes, mdfes, nfcom] = await Promise.all([
		xmlsNotas(ids(deNota)), xmlsCte(doModelo('57')),
		doModelo('58').length ? opcional(`SELECT FATUR id, XML_NFE xml, XML_PED_CANC cancelamento FROM ${PRI()}.xml_mdfe WHERE FATUR IN (:ids) ORDER BY CODIGO`, { ids: ids(doModelo('58')) }) : [],
		doModelo('62').length ? opcional(`SELECT NOTA_FISCAL_ID id, XML_RESPOSTA xml FROM ${PRI()}.nota_fiscal_comunicacoes WHERE NOTA_FISCAL_ID IN (:ids) ORDER BY ID`, { ids: ids(doModelo('62')) }) : [],
	]);
	const [mapaMdfe, mapaNfcom] = [porId(mdfes, 'id'), porId(nfcom, 'id')];
	return new Map(lote.map((d) => {
		if (d.modelo === '57') return [d, ctes.get(d.id)];
		if (d.modelo === '58') return [d, mapaMdfe.get(d.id)];
		if (d.modelo === '62') return [d, mapaNfcom.get(d.id)];
		const x = notas.get(d.id) || {};
		if (d.modelo === '59') return [d, { xml: x.XML_CFE, cancelamento: x.XML_CFE_CANCELADO }];
		if (d.modelo === '99') return [d, { xml: x.XML_NFSE, cancelamento: x.XML_NFSE_CANCELADA }];
		return [d, { xml: x.XML_NFE, nfse: x.XML_NFSE, cancelamento: x.XML_PED_CANC, carta: x.XML_CARTA }];
	}));
}

const MODELOS_RECEBIDOS = ['55', '57', '62', '65', '99'];

/**
 * Documentos recebidos: os lançados com entrada no mês e, para quem vê todas as notas da empresa, os que chegaram da SEFAZ
 * (nfe_destinadas) com emissão no mês e ainda não foram lançados.
 */
async function recebidos({ filial, de, ate }, ctx) {
	const repl = { filial, de, ate, modelos: MODELOS_RECEBIDOS };
	const lancadas = (await b.consultar(`${SELECT_NOTA()} WHERE N.FILIAL = :filial AND S.ORIGEM = 'T' AND T.ENT_SAI = 'E' AND S.MODELO IN (:modelos) AND IFNULL(N.CANCELADA, 'N') <> 'S'
		AND N.DATA_SAIDA_ENTRADA BETWEEN :de AND :ate${ctx.visivelNotas || ''} ORDER BY S.MODELO, N.NUMERO_NF, N.CODIGO`, repl)).map((l) => ({ ...daNota(l, 'RECEBIDO'), classe: 'AUTORIZADA' }));
	if (!ctx.completa) return lancadas;
	const chaves = new Set(lancadas.map((d) => d.chave).filter(Boolean));
	const destinadas = await opcional(`SELECT ID id, TIPO_NFE tipo, CHAVE_NFE chave, NOME participante, ${DATA('DATA_EMISSAO')} emissao, VALOR_NFE valor, SITUACAO_NFE situacao
		FROM ${PRI()}.nfe_destinadas WHERE EMPRESA = :filial AND DATA_EMISSAO BETWEEN :de AND :ate ORDER BY TIPO_NFE DESC, DATA_EMISSAO, ID`, repl);
	return [...lancadas, ...destinadas.filter((l) => !chaves.has(t(l.chave))).map((l) => {
		const chave = t(l.chave);
		return { ...documento({ ...l, serie: chave.slice(22, 25), serie_nome: String(n(chave.slice(22, 25))), numero: chave.slice(25, 34) }, 'RECEBIDO', l.tipo === 'CTE' ? '57' : '55', [t(l.situacao)]), resumo: true };
	})];
}

function abrir(gz) {
	try { return zlib.gunzipSync(Buffer.from(gz)).toString('utf8'); } catch (e) { return ''; }
}

/** XML de um lote de recebidos: o da nota lançada ou, sem ele, o que veio da SEFAZ para a mesma chave. */
async function xmlsRecebidos(lote, filial, ctx) {
	const lancadas = lote.filter((d) => !d.resumo);
	const [notas, ctes] = await Promise.all([xmlsNotas(lancadas.filter((d) => d.modelo !== '57').map((d) => d.id)), xmlsCte(lancadas.filter((d) => d.modelo === '57'))]);
	const xmls = new Map(lancadas.map((d) => {
		if (d.modelo === '57') return [d, ctes.get(d.id).xml];
		const x = notas.get(d.id) || {};
		return [d, regras.xmlDe(d.modelo === '99' ? x.XML_NFSE : x.XML_NFE)];
	}));
	const chaves = ctx.completa ? lote.filter((d) => !xmls.get(d) && d.chave.length === 44).map((d) => d.chave) : [];
	if (!chaves.length) return xmls;
	const repl = { filial, chaves };
	const [guardados, antigos] = await Promise.all([
		opcional(`SELECT n.CHAVE_NFE chave, x.XML_GZ gz FROM ${PRI()}.nfe_destinadas n JOIN ${PRI()}.dfe_documento_xml x ON x.NFE_DESTINADAS_ID = n.ID AND x.TIPO = 'COMPLETO'
			WHERE n.EMPRESA = :filial AND n.CHAVE_NFE IN (:chaves)`, repl),
		opcional(`SELECT CHAVE_NFE chave, XML xml FROM ${PRI()}.nfe_destinadas WHERE EMPRESA = :filial AND CHAVE_NFE IN (:chaves) AND IFNULL(XML, '') <> ''`, repl),
	]);
	// O desktop também guarda o resumo (resNFe) em XML: só o documento completo serve
	const completo = (x) => (/<(\w+:)?(NFe|CTe|CTeOS|nfeProc|procNFe|cteProc|procCTe)[\s>]/.test(x) ? regras.xmlDe(x) : '');
	const porChave = new Map(antigos.map((l) => [t(l.chave), completo(String(l.xml || ''))]));
	for (const l of guardados) porChave.set(t(l.chave), abrir(l.gz) || porChave.get(t(l.chave)));
	for (const d of lote) if (!xmls.get(d)) xmls.set(d, porChave.get(d.chave) || '');
	return xmls;
}

/** Inutilizações homologadas no mês, no ambiente da empresa (param_nfe). */
async function inutilizacoes({ filial, de, ate }) {
	return (await opcional(`SELECT i.CODIGO id, S.MODELO modelo, TRIM(S.NOME) serie_nome, i.NUM_INICIO inicio, i.NUM_FIM fim, DATE_FORMAT(i.DATA, '%Y-%m-%d') data, i.PROTOCOLO_NFE protocolo,
		TRIM(i.JUSTIFICATIVA) justificativa, TRIM(i.CHAVE_NF) chave, i.XML_ASSINATURA xml
		FROM ${PRI()}.num_inut_serie i JOIN ${PRI()}.series S ON S.CODIGO = i.SERIE
		WHERE i.FILIAL = :filial AND i.DATA >= :de AND i.DATA < DATE_ADD(:ate, INTERVAL 1 DAY)
		  AND i.AMBIENTE_NFE = IFNULL((SELECT p.AMBIENTE FROM ${PRI()}.param_nfe p WHERE p.FILIAL = i.FILIAL LIMIT 1), 1)
		ORDER BY S.MODELO, S.NOME, i.NUM_INICIO`, { filial, de, ate }))
		.map((l) => ({ ...l, id: n(l.id), modelo: t(l.modelo), tipo: regras.nomeModelo(t(l.modelo)), inicio: n(l.inicio), fim: n(l.fim), protocolo: n(l.protocolo) ? String(l.protocolo) : '', xml: regras.xmlDe(l.xml) }));
}

module.exports = { LOTE, empresa, proprios, xmlsProprios, recebidos, xmlsRecebidos, inutilizacoes, semEstrutura };
