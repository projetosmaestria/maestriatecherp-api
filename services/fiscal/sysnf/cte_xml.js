const { SignedXml } = require('xml-crypto');
const { DOMParser } = require('@xmldom/xmldom');
const b = require('./banco');
const bancoEmpresa = require('../../../utils/banco_empresa');
const parametros = require('./parametros');
const { requisitar } = require('./cliente');
const { ErroDocumento } = require('./erros');
const cte = require('./cte');

/*
 * XML autorizado do CT-e guardado em xml_cte: leitura e "Recuperar XML" (menu de contexto da Consulta CTe do desktop).
 *
 * O desktop monta o CT-e de novo pelo cadastro, assina outra vez e guarda esse XML, sem o protocolo: não é o documento
 * que a SEFAZ autorizou. Aqui só entra o XML autorizado, nesta ordem:
 *   1. o arquivo que o usuário anexou (da pasta "CT-e Emitidas" do desktop ou da contabilidade), com a assinatura conferida;
 *   2. o que o SysNF guardou na transmissão;
 *   3. CT-e assinado sem o protocolo: o protocolo vem da consulta na SEFAZ e só é juntado se os dois tiverem o mesmo digest.
 */
const PRI = () => bancoEmpresa.banco('principal');
const NS_CTE = 'http://www.portalfiscal.inf.br/cte';
const NS_ASSINATURA = 'http://www.w3.org/2000/09/xmldsig#';
const int = (v) => Math.trunc(Number(v)) || 0;
const so = (v) => String(v ?? '').replace(/\D/g, '');
const paraTexto = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : String(v ?? ''));
const LIMITE = 5 * 1024 * 1024;
const RECUPERAVEIS = ['A', 'C', 'D'];

/** XML do CT-e guardado no SAX ('' quando não há). */
async function lerGuardado(id) {
	const [x] = await b.consultar(`SELECT XML_CTE FROM ${PRI()}.xml_cte WHERE LIG_ID_CTE = :c AND IFNULL(XML_CTE, '') <> '' ORDER BY ID DESC LIMIT 1`, { c: int(id) });
	return paraTexto(x && x.XML_CTE);
}

function abrir(xml) {
	const falhar = (nivel, mensagem) => { if (nivel !== 'warning') throw new Error(mensagem); };
	return new DOMParser({ onError: falhar }).parseFromString(xml.replace(/^\uFEFF/, '').trim(), 'text/xml');
}
const primeiro = (no, tag, ns = NS_CTE) => (no ? no.getElementsByTagNameNS(ns, tag)[0] : null) || null;
const valorDe = (no, tag, ns) => { const e = primeiro(no, tag, ns); return e ? String(e.textContent || '').trim() : ''; };

/**
 * O que há no XML: { chave, digest, protocolo, digestProtocolo, chaveProtocolo, completo }; null se não for um CT-e. `completo`: tem o
 * protocolo de autorização da mesma chave e do mesmo digest.
 */
function analisar(xml) {
	if (!/<(\w+:)?infCte[\s>]/.test(String(xml || ''))) return null;
	let doc;
	try { doc = abrir(String(xml)); } catch (e) { return null; }
	const inf = primeiro(doc, 'infCte');
	if (!inf) return null;
	const prot = primeiro(doc, 'infProt');
	const r = {
		chave: so(inf.getAttribute('Id')), digest: valorDe(doc, 'DigestValue', NS_ASSINATURA),
		protocolo: so(valorDe(prot, 'nProt')), digestProtocolo: valorDe(prot, 'digVal'), chaveProtocolo: so(valorDe(prot, 'chCTe')),
	};
	r.completo = Boolean(r.protocolo && r.chaveProtocolo === r.chave && (!r.digestProtocolo || r.digestProtocolo === r.digest));
	return r;
}

/** A assinatura confere e cobre o documento da chave (qualquer alteração no conteúdo depois de assinado reprova). `prefixo`: CTe ou MDFe. */
function assinaturaConfere(xml, chave, prefixo = 'CTe') {
	try {
		const texto = String(xml).replace(/^\uFEFF/, '').trim();
		const assinatura = primeiro(abrir(texto), 'Signature', NS_ASSINATURA);
		if (!assinatura) return false;
		const v = new SignedXml({ getCertFromKeyInfo: SignedXml.getCertFromKeyInfo });
		v.loadSignature(assinatura);
		return v.getReferences().some((r) => r.uri === `#${prefixo}${chave}`) && v.checkSignature(texto);
	} catch (e) { return false; }
}

/** cteProc com o CT-e assinado e o protocolo devolvido pela SEFAZ, sem mexer no texto assinado. */
function juntarProtocolo(xml, protocolo) {
	const [conhecimento] = String(xml).match(/<CTe[\s>][\s\S]*<\/CTe>/) || [];
	if (!conhecimento || !/<protCTe[\s>]/.test(String(protocolo || ''))) return '';
	return `<cteProc xmlns="${NS_CTE}" versao="4.00">${conhecimento}${String(protocolo).replace(/^\s*<\?xml[^>]*\?>/, '').trim()}</cteProc>`;
}

/** O arquivo anexado, conferido: precisa ser deste CT-e e estar com a assinatura íntegra. */
function conferirArquivo(arquivo, cab) {
	const recusar = (m) => { throw new ErroDocumento(422, m, { codigo: 'arquivo_invalido' }); };
	const xml = String(arquivo);
	if (xml.length > LIMITE) recusar('O arquivo passou de 5 MB: não é o XML de um CT-e.');
	const a = analisar(xml);
	if (!a) recusar('O arquivo não é o XML de um CT-e.');
	if (a.chave !== cab.CHAVE_CTE) recusar(`O arquivo é de outro CT-e (chave ${a.chave || 'não informada'}).`);
	if (!assinaturaConfere(xml, a.chave)) recusar('A assinatura do arquivo não confere: o conteúdo foi alterado depois da autorização ou o arquivo está incompleto.');
	// Quem assina o arquivo não basta: o conteúdo precisa ser o que a SEFAZ autorizou (digest ou protocolo gravados no CT-e)
	const digest = String(cab.DIGEST_VALUE_CTE || '').trim();
	if (digest && digest !== a.digest && so(cab.PROTOCOLO_CTE) !== a.protocolo) recusar('O arquivo não é o XML autorizado deste CT-e: o conteúdo e o protocolo são diferentes dos gravados no MaestriaTech.');
	return { xml, ...a };
}

/** Busca o XML no SysNF; '' quando ele não tem o CT-e ou não responde. */
async function doSysnf(config, chave, opcoes) {
	try {
		const r = await requisitar(config, { caminho: `/api/v1/cte/${chave}/xml`, binario: true, ...opcoes });
		return r.arquivo && r.arquivo.buffer ? r.arquivo.buffer.toString('utf8') : '';
	} catch (e) {
		if (e.status !== 404) console.error('CT-e: XML não veio do SysNF:', e.message);
		return '';
	}
}

/**
 * Recupera o XML autorizado e guarda em xml_cte. `arquivo`: texto do XML anexado (opcional). Devolve { gravado, origem
 * ('guardado' | 'arquivo' | 'sysnf' | 'sefaz'), protocolo, mensagem }. 409 situação sem XML autorizado; 422 arquivo recusado;
 * 404 (codigo xml_nao_encontrado) quando só o arquivo resolve.
 */
async function recuperar(id, { arquivo = '' } = {}, { http, env } = {}) {
	const cab = await cte.lerCabecalho(id);
	const s = cab.SITUACAO_CTE;
	if (!RECUPERAVEIS.includes(s)) {
		throw new ErroDocumento(409, `O CT-e está ${cte.SITUACOES[s] || s}: só há XML autorizado depois da resposta da SEFAZ.${['T', 'P'].includes(s) ? ' Use "Consultar na SEFAZ".' : ''}`, { situacao: s });
	}
	if (!cab.CHAVE_CTE) throw new ErroDocumento(422, 'O CT-e não tem a chave de acesso gravada.', { situacao: s });

	const anexado = String(arquivo || '').trim() ? conferirArquivo(arquivo, cab) : null;
	const guardado = await lerGuardado(cab.ID_CTE);
	const doBanco = analisar(guardado);
	const doCte = (a) => Boolean(a && a.chave === cab.CHAVE_CTE);
	if (doCte(doBanco) && doBanco.completo) return { gravado: false, origem: 'guardado', protocolo: doBanco.protocolo, mensagem: 'O XML autorizado deste CT-e já está guardado no MaestriaTech.' };

	const gravar = async (xml, origem, mensagem) => {
		await cte.gravarXml(null, cab.ID_CTE, cte.xmlAscii(xml.replace(/^\uFEFF/, '').trim()));
		return { gravado: true, origem, protocolo: analisar(xml).protocolo, mensagem };
	};
	if (anexado && anexado.completo) return gravar(anexado.xml, 'arquivo', 'O XML do arquivo foi conferido e guardado no MaestriaTech.');

	const config = await parametros.ler(cab.FILIAL);
	let semSysnf = '';
	try { cte.exigirConfiguracao(config, env); } catch (e) { semSysnf = e.message; }
	const candidatos = [anexado && anexado.xml, doCte(doBanco) && guardado].filter(Boolean);
	if (!semSysnf) {
		const opcoes = { http, env: env || process.env };
		const xml = await doSysnf(config, cab.CHAVE_CTE, opcoes);
		const a = analisar(xml);
		if (doCte(a) && a.completo) return gravar(xml, 'sysnf', 'O XML autorizado foi recuperado do SysNF e guardado no MaestriaTech.');
		if (doCte(a)) candidatos.push(xml);
		if (candidatos.length) {
			const r = await cte.consultarNaSefaz(config, cab.CHAVE_CTE, await cte.ambienteDoCte(cab), opcoes)
				.catch((e) => { console.error('CT-e: protocolo não veio da SEFAZ:', e.message); return null; });
			if (!r || !r.protocolo_xml) throw new ErroDocumento(503, 'O CT-e está guardado sem o protocolo, e a SEFAZ não o devolveu agora. Tente de novo em alguns minutos ou anexe o XML autorizado.', { codigo: 'protocolo_indisponivel' });
			for (const c of candidatos) {
				const junto = juntarProtocolo(c, r.protocolo_xml);
				const j = analisar(junto);
				if (doCte(j) && j.completo && j.digestProtocolo && assinaturaConfere(junto, j.chave)) return gravar(junto, 'sefaz', 'O protocolo veio da SEFAZ e o XML autorizado foi guardado no MaestriaTech.');
			}
		}
	}
	if (candidatos.length) {
		throw new ErroDocumento(422, semSysnf
			? 'O XML está sem o protocolo de autorização, e a empresa não consulta a SEFAZ pelo SysNF. Anexe o XML com o protocolo (cteProc).'
			: 'O XML encontrado não é o que a SEFAZ autorizou (o protocolo é de outro conteúdo). Anexe o XML com o protocolo (cteProc).', { codigo: 'xml_nao_encontrado' });
	}
	throw new ErroDocumento(404, 'O XML autorizado não está no MaestriaTech nem no SysNF. Anexe o arquivo XML do CT-e (pasta "CT-e Emitidas" do MaestriaTech desktop ou o enviado à contabilidade).', { codigo: 'xml_nao_encontrado' });
}

module.exports = { lerGuardado, analisar, assinaturaConfere, juntarProtocolo, recuperar };
