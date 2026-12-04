const { zipSync, strToU8 } = require('fflate');
const b = require('../../financeiro/baixa/banco');
const impressao = require('../impressao_faturamento/impressao');
const { texto } = require('../../../utils/valores');
const consulta = require('./consulta');
const regras = require('./regras');
const t = require('./tabelas');

/*
 * Exportação dos documentos escolhidos: os arquivos de cada um (XML guardado no banco, com o evento de cancelamento, ou
 * o DANFE em PDF da NF-e), o .zip com todos, a marcação "exportado" e o envio por e-mail ao destinatário.
 * Só lê o banco, exceto a marcação (cad_nf.EXPORTADO), feita por quem chama, na transação dele.
 */

const EMAIL_VALIDO = /^[^\s@;,]+@[^\s@;,]+\.[^\s@;,]+$/;
const numero = (v) => Number(v) || 0;
const textoXml = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v || '')).trim();
const nomeDoc = (d) => `${d.modelo_nome} ${d.serie_nome || d.serie}-${d.numero}`;

/** Ids da requisição (números ou, no CT-e, "P123"/"T456"), sem repetidos, dentro do limite do formato. */
function idsDaRequisicao(documento, lista, formato) {
	const ids = [...new Set((Array.isArray(lista) ? lista : String(lista || '').split(',')).map((x) => texto(x)).filter(Boolean))]
		.filter((x) => (documento === 'cte' ? /^[PT]\d+$/.test(x) : /^\d+$/.test(x)));
	if (!ids.length) throw regras.erro(422, 'Marque ao menos um documento.');
	const limite = formato === 'pdf' ? t.LIMITES.pdf : t.LIMITES.xml;
	if (ids.length > limite) throw regras.erro(422, `Exporte no máximo ${limite} documentos de cada vez em ${t.FORMATOS[formato]}.`);
	return ids;
}

// ---------------------------------------------------------------- Leitura dos documentos e dos XML

/** Último registro de XML de cada nota (xml_fatur), por coluna. */
async function xmlsDasNotas(codigos) {
	if (!codigos.length) return new Map();
	const l = await b.consultar(`SELECT x.FATUR AS nota, x.XML_NFE, x.XML_PED_CANC, x.XML_NFSE, x.XML_CFE, x.XML_CFE_CANCELADO FROM ${b.PRI()}.xml_fatur x
		JOIN (SELECT FATUR, MAX(CODIGO) AS ultimo FROM ${b.PRI()}.xml_fatur WHERE FATUR IN (:codigos) GROUP BY FATUR) u ON u.ultimo = x.CODIGO`, { codigos });
	return new Map(l.map((x) => [numero(x.nota), x]));
}

async function xmlsNfcom(codigos) {
	if (!codigos.length || !(await consulta.tabelas()).has('nota_fiscal_comunicacoes')) return new Map();
	const l = await b.consultar(`SELECT NOTA_FISCAL_ID AS nota, XML_RESPOSTA AS xml FROM ${b.PRI()}.nota_fiscal_comunicacoes WHERE NOTA_FISCAL_ID IN (:codigos) ORDER BY ID`, { codigos });
	return new Map(l.map((x) => [numero(x.nota), x.xml]));
}

/** Notas pedidas que o usuário pode ver, com os XML. */
async function notas(ids, ctx) {
	const codigos = ids.map(Number);
	const linhas = await b.consultar(`SELECT ${consulta.SELECT_NOTA()} ${consulta.FROM_NOTA()} WHERE N.CODIGO IN (:codigos)${ctx.visivelNotas || ''}`, { codigos });
	const [xmls, nfcom] = await Promise.all([xmlsDasNotas(codigos), xmlsNfcom(codigos.filter((c) => linhas.some((l) => numero(l.id) === c && String(l.modelo) === '62')))]);
	return linhas.map((l) => ({ ...consulta.linhaNota(l), xml: xmls.get(numero(l.id)) || {}, xml_nfcom: nfcom.get(numero(l.id)) }));
}

async function ctes(ids, ctx) {
	const tabs = await consulta.tabelas();
	const proprios = ids.filter((i) => i[0] === 'P').map((i) => Number(i.slice(1)));
	const terceiros = ids.filter((i) => i[0] === 'T').map((i) => Number(i.slice(1)));
	const docs = [];
	if (proprios.length && tabs.has('cad_cte')) {
		const l = await b.consultar(`SELECT N.ID_CTE AS id, N.LIG_ID_FILIAL AS filial, N.LIG_ID_SERIE AS serie, TRIM(S.NOME) AS serie_nome, N.NUMERO_CTE AS numero, TRIM(N.CHAVE_CTE) AS chave,
			TRIM(C.EMAIL_FISCAL) AS email, TRIM(C.NOME) AS destinatario_nome, N.SITUACAO_CTE AS situacao, N.CANCELADA AS cancelada
			FROM ${b.PRI()}.cad_cte N LEFT JOIN ${b.PRI()}.series S ON S.CODIGO = N.LIG_ID_SERIE LEFT JOIN ${b.PUB()}.cad_clie C ON C.CODIGO = N.LIG_ID_TOMADOR
			WHERE N.ID_CTE IN (:proprios) ${String(ctx.filiaisEmpresa || '').replace(/e\.FILIAL/g, 'N.LIG_ID_FILIAL')}`, { proprios });
		docs.push(...l.map((x) => ({ ...x, origem: 'P', id: `P${x.id}`, lig: numero(x.id) })));
	}
	if (terceiros.length) {
		const l = await b.consultar(`SELECT N.CODIGO AS id, N.FILIAL AS filial, N.SERIE AS serie, TRIM(S.NOME) AS serie_nome, N.NUMERO_NF AS numero, TRIM(N.CHAVE_NFE) AS chave,
			TRIM(IF(N.CLI_FOR = 'C', C.EMAIL_FISCAL, F.EMAIL)) AS email, TRIM(IF(N.CLI_FOR = 'C', C.NOME, F.RAZAO_SOCIAL)) AS destinatario_nome, N.SITUACAO_NFE AS situacao, N.CANCELADA AS cancelada
			${consulta.FROM_NOTA()} WHERE N.CODIGO IN (:terceiros) AND S.MODELO = '57'${ctx.visivelNotas || ''}`, { terceiros });
		docs.push(...l.map((x) => ({ ...x, origem: 'T', id: `T${x.id}`, lig: numero(x.id) })));
	}
	// xml_cte não tem índice em LIG_ID_CTE: uma consulta só para todos os CT-e
	const ligs = docs.map((d) => d.lig);
	const xmls = ligs.length && tabs.has('xml_cte')
		? await b.consultar(`SELECT LIG_ID_CTE AS lig, XML_CTE AS xml FROM ${b.PRI()}.xml_cte WHERE LIG_ID_CTE IN (:ligs) AND IFNULL(XML_CTE, '') <> '' ORDER BY ID`, { ligs }) : [];
	const xmlDe = new Map(xmls.map((x) => [numero(x.lig), x.xml]));
	return docs.map((d) => ({
		documento: 'cte', id: d.id, filial: numero(d.filial), modelo: '57', modelo_nome: 'CT-e', serie: numero(d.serie), serie_nome: d.serie_nome || '', numero: numero(d.numero),
		chave: d.chave || '', email: d.email || '', destinatario_nome: d.destinatario_nome || '', cancelada: d.cancelada === 'S' || d.situacao === 'C', xml_cte: xmlDe.get(d.lig),
	}));
}

async function mdfes(ids, ctx) {
	const tabs = await consulta.tabelas();
	if (!tabs.has('cad_mdfe')) return [];
	const codigos = ids.map(Number);
	const l = await b.consultar(`SELECT N.codigo AS id, N.filial AS filial, N.serie AS serie, TRIM(S.NOME) AS serie_nome, N.numero_mdfe AS numero, TRIM(N.chave_mdfe) AS chave,
		N.situacao_mdfe AS situacao, N.CANCELADA AS cancelada
		FROM ${b.PRI()}.cad_mdfe N LEFT JOIN ${b.PRI()}.series S ON S.CODIGO = N.serie WHERE N.codigo IN (:codigos) ${String(ctx.filiaisEmpresa || '').replace(/e\.FILIAL/g, 'N.filial')}`, { codigos });
	const xmls = tabs.has('xml_mdfe') && l.length
		? await b.consultar(`SELECT FATUR AS id, XML_NFE AS xml, XML_PED_CANC AS cancelamento FROM ${b.PRI()}.xml_mdfe WHERE FATUR IN (:codigos) ORDER BY CODIGO`, { codigos }) : [];
	const xmlDe = new Map(xmls.map((x) => [numero(x.id), x]));
	return l.map((d) => ({
		documento: 'mdfe', id: numero(d.id), filial: numero(d.filial), modelo: '58', modelo_nome: 'MDF-e', serie: numero(d.serie), serie_nome: d.serie_nome || '', numero: numero(d.numero),
		chave: d.chave || '', email: '', destinatario_nome: '', cancelada: d.cancelada === 'S' || d.situacao === 'C', xml_mdfe: xmlDe.get(numero(d.id)) || {},
	}));
}

/** Documentos pedidos (na ordem pedida) e os que não foram encontrados ou estão fora do que o usuário vê. */
async function carregar(documento, ids, ctx) {
	const lidos = documento === 'cte' ? await ctes(ids, ctx) : documento === 'mdfe' ? await mdfes(ids, ctx) : await notas(ids, ctx);
	const porId = new Map(lidos.map((d) => [String(d.id), d]));
	const fora = ids.filter((i) => !porId.has(String(i)));
	if (fora.length) throw regras.erro(404, `Documento(s) não encontrado(s) ou fora do que você pode ver: ${fora.slice(0, 20).join(', ')}.`);
	return ids.map((i) => porId.get(String(i)));
}

// ---------------------------------------------------------------- Arquivos de cada documento

/** Arquivos XML do documento ([{ nome, conteudo }]) ou o motivo de não haver. */
function arquivosXml(d) {
	const base = regras.baseArquivo({ ...d, prefixo: d.documento === 'notas' ? 'nota' : d.documento });
	const um = (nome, xml) => (textoXml(xml) ? [{ nome, conteudo: textoXml(xml) }] : []);
	let arquivos = [];
	if (d.documento === 'cte') arquivos = um(`${base}-cte.xml`, d.xml_cte);
	else if (d.documento === 'mdfe') arquivos = [...um(`${base}-mdfe.xml`, d.xml_mdfe.xml), ...(d.cancelada ? um(`${base}-procEventoMDFe.xml`, d.xml_mdfe.cancelamento) : [])];
	else if (['55', '65'].includes(d.modelo)) arquivos = [...um(`${base}-nfe.xml`, d.xml.XML_NFE), ...(d.cancelada ? um(`${base}-procEventoNFe.xml`, d.xml.XML_PED_CANC) : [])];
	else if (d.modelo === '59') arquivos = [...um(`${base}.xml`, d.xml.XML_CFE), ...(d.cancelada ? um(`${base}-procEventoCFE.xml`, d.xml.XML_CFE_CANCELADO) : [])];
	else if (d.modelo === '99') arquivos = um(`${base}-nfse.xml`, d.xml.XML_NFSE);
	else if (d.modelo === '62') arquivos = um(`${base}-NFCom.xml`, d.xml_nfcom);
	else return { motivo: 'nota de comunicação/telecomunicação (modelo 21/22) não tem XML: imprima pelo MaestriaTech desktop' };
	// Sem o XML do documento (só o do evento, ou nenhum), não há o que exportar
	if (!arquivos.some((a) => !/-procEvento/.test(a.nome))) {
		return { motivo: 'o XML autorizado não está guardado no banco (recupere-o pelo MaestriaTech desktop)' };
	}
	const temEvento = d.documento === 'mdfe' || ['55', '65', '59'].includes(d.modelo);
	const semEvento = d.cancelada && temEvento && !arquivos.some((a) => /-procEvento/.test(a.nome));
	const aviso = semEvento ? 'cancelada sem o XML do evento de cancelamento guardado: foi só o XML da autorização' : '';
	return { arquivos, aviso };
}

/** DANFE em PDF (só NF-e modelo 55 de série própria que imprime DANFE) ou o motivo de não haver. */
async function arquivoPdf(d) {
	if (d.documento !== 'notas' || d.modelo !== '55') return { motivo: `o MaestriaTech gera o PDF só do DANFE da NF-e (modelo 55); exporte o ${d.modelo_nome} em XML` };
	const nota = {
		codigo: d.id, numero: d.numero, serie: d.serie_nome, tipo_impressao: d.tipo_impressao, origem: d.origem, situacao_nfe: d.situacao, cancelada: d.cancelada,
		xml: textoXml(d.xml.XML_NFE), tem_xml: Boolean(textoXml(d.xml.XML_NFE)),
	};
	try {
		const r = await impressao.gerarPdf([nota]);
		return { arquivos: [{ nome: `${regras.baseArquivo({ ...d, prefixo: 'nfe' })}.pdf`, conteudo: r.pdf }] };
	} catch (e) {
		const falha = e.detalhes && e.detalhes.falhas && e.detalhes.falhas[0];
		return { motivo: (falha && falha.motivo) || e.message };
	}
}

async function arquivosDe(d, formato) {
	return formato === 'pdf' ? arquivoPdf(d) : arquivosXml(d);
}

// ---------------------------------------------------------------- ZIP e e-mail

/** Junta os arquivos num .zip (nomes repetidos ganham um sufixo). */
function zipar(arquivos) {
	const entradas = {};
	for (const a of arquivos) {
		let nome = a.nome;
		for (let i = 2; entradas[nome]; i += 1) nome = a.nome.replace(/(\.\w+)$/, `-${i}$1`);
		entradas[nome] = Buffer.isBuffer(a.conteudo) ? new Uint8Array(a.conteudo) : strToU8(a.conteudo);
	}
	return Buffer.from(zipSync(entradas, { level: 6 }));
}

/**
 * Exporta os documentos: { zip (Buffer), arquivos, exportados, falhas e avisos: [{ id, documento, motivo }] }.
 * Sem nenhum arquivo, recusa (422) com as falhas.
 */
async function exportar({ documento, ids, formato }, ctx) {
	const lista = idsDaRequisicao(documento, ids, formato);
	const docs = await carregar(documento, lista, ctx);
	const arquivos = [];
	const exportados = [];
	const falhas = [];
	const avisos = [];
	for (const d of docs) {
		const r = await arquivosDe(d, formato);
		if (r.motivo) { falhas.push({ id: d.id, documento: nomeDoc(d), motivo: r.motivo }); continue; }
		if (r.aviso) avisos.push({ id: d.id, documento: nomeDoc(d), motivo: r.aviso });
		arquivos.push(...r.arquivos);
		exportados.push(d);
	}
	if (!arquivos.length) throw regras.erro(422, `Nenhum documento pôde ser exportado: ${falhas.slice(0, 5).map((f) => `${f.documento} (${f.motivo})`).join('; ')}${falhas.length > 5 ? '...' : ''}.`, falhas.map((f) => `${f.documento}: ${f.motivo}`));
	return { zip: zipar(arquivos), arquivos: arquivos.length, exportados, falhas, avisos };
}

/** Marca as notas exportadas (cad_nf.EXPORTADO = 'S', como a exportação de uma nota no desktop). Devolve as que mudaram. */
async function marcarExportadas(exportados, tr) {
	const codigos = exportados.filter((d) => d.documento === 'notas' && !d.exportado).map((d) => d.id);
	if (codigos.length) await b.executar(`UPDATE ${b.PRI()}.cad_nf SET EXPORTADO = 'S' WHERE CODIGO IN (:codigos)`, { codigos }, tr);
	return codigos;
}

/** Título do e-mail de cada empresa (param_nfe.OPCAO_TITULO_EMAIL). */
async function titulosPorEmpresa(filiais) {
	if (!filiais.length) return new Map();
	const l = await b.consultar(`SELECT a.FILIAL AS filial, a.OPCAO_TITULO_EMAIL AS opcao, a.TITULO_EMAIL AS personalizado, TRIM(e.NOME_FANTASIA) AS fantasia
		FROM ${b.PRI()}.param_nfe a JOIN ${b.PRI()}.empresas e ON e.FILIAL = a.FILIAL WHERE a.FILIAL IN (:filiais)`, { filiais }).catch(() => []);
	return new Map(l.map((x) => [numero(x.filial), x]));
}

/**
 * Envia cada documento ao e-mail do destinatário (o fiscal do cliente; o do fornecedor; o do tomador no CT-e), pelo
 * servidor de e-mail da empresa. dep: { smtpDaEmpresa(filial), enviar(transporte, mensagem) } (o envio é injetado:
 * os testes usam um servidor falso). Devolve { enviados: [{ id, documento, para }], falhas }.
 */
async function enviarEmails({ documento, ids, formato }, ctx, dep) {
	const lista = idsDaRequisicao(documento, ids, formato);
	if (lista.length > t.LIMITES.email) throw regras.erro(422, `Envie no máximo ${t.LIMITES.email} documentos por e-mail de cada vez.`);
	const docs = await carregar(documento, lista, ctx);
	const titulos = await titulosPorEmpresa([...new Set(docs.map((d) => d.filial))]);
	const smtps = new Map();
	const enviados = [];
	const falhas = [];
	for (const d of docs) {
		const para = String(d.email || '').split(/[;,\s]+/).map((x) => x.trim()).filter((x) => EMAIL_VALIDO.test(x));
		if (!para.length) { falhas.push({ id: d.id, documento: nomeDoc(d), motivo: d.email ? `e-mail inválido no cadastro (${d.email})` : 'destinatário sem e-mail fiscal no cadastro' }); continue; }
		const r = await arquivosDe(d, formato);
		if (r.motivo) { falhas.push({ id: d.id, documento: nomeDoc(d), motivo: r.motivo }); continue; }
		if (!smtps.has(d.filial)) smtps.set(d.filial, await dep.smtpDaEmpresa(d.filial));
		const smtp = smtps.get(d.filial);
		if (smtp.erro) { falhas.push({ id: d.id, documento: nomeDoc(d), motivo: smtp.erro }); continue; }
		const tipo = formato === 'pdf' ? 'DANFE' : `XML d${d.documento === 'mdfe' ? 'o MDF-e' : d.documento === 'cte' ? 'o CT-e' : 'a nota'}`;
		try {
			await dep.enviar(smtp.transporte, {
				from: smtp.de, to: para.join(', '), subject: regras.tituloEmail(titulos.get(d.filial) || {}, d),
				html: `<p>Segue em anexo o ${tipo} ${escapar(nomeDoc(d))}${smtp.empresa ? `, emitido por ${escapar(smtp.empresa)}` : ''}.</p>${d.chave ? `<p>Chave de acesso: <b>${escapar(d.chave)}</b></p>` : ''}`,
				attachments: r.arquivos.map((a) => ({ filename: a.nome, content: a.conteudo, contentType: a.nome.endsWith('.pdf') ? 'application/pdf' : 'application/xml' })),
			});
			enviados.push({ id: d.id, documento: nomeDoc(d), para: para.join(', ') });
		} catch (e) {
			falhas.push({ id: d.id, documento: nomeDoc(d), motivo: `o servidor de e-mail não aceitou o envio (${e.message})` });
		}
	}
	return { enviados, falhas };
}

const escapar = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

module.exports = { idsDaRequisicao, carregar, arquivosXml, arquivoPdf, zipar, exportar, marcarExportadas, enviarEmails, nomeDoc };
