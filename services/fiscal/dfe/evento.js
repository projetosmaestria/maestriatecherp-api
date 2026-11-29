const { SignedXml } = require('xml-crypto');
const { NS } = require('./soap');
const { EVENTOS_NFE, EVENTOS_CTE, JUSTIFICATIVA, UFS } = require('./constantes');
const { certBase64 } = require('./certificado');

/*
 * Eventos da manifestação (NF-e: 210200, 210210, 210220 e 210240 no Ambiente Nacional, cOrgao 91) e do tomador do CT-e
 * (610110, na SEFAZ autorizadora, cOrgao = UF do emitente), assinados com o A1 da empresa (XMLDSig enveloped: C14N,
 * RSA-SHA1 e SHA1, como pedem os leiautes; Reference ao Id do infEvento; KeyInfo com o certificado).
 *
 *   Id da NF-e: "ID" + tpEvento + chave + nSeqEvento com 2 dígitos (54 caracteres)
 *   Id do CT-e: "ID" + tpEvento + chave + nSeqEvento com 3 dígitos (55 caracteres)
 */

const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature';
const RSA_SHA1 = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1';
const SHA1 = 'http://www.w3.org/2000/09/xmldsig#sha1';

class ErroEvento extends Error {
	constructor(mensagem, extra = {}) { super(mensagem); Object.assign(this, extra); }
}

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const escapar = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Justificativa: sem quebras e espaços repetidos (o leiaute não aceita espaço nas pontas)
const limparTexto = (t) => String(t ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();

/** Data e hora com fuso (AAAA-MM-DDThh:mm:ss-03:00), como pede o leiaute. */
function dataHoraComFuso(d = new Date()) {
	const p = (n) => String(Math.abs(n)).padStart(2, '0');
	const fuso = -d.getTimezoneOffset();
	const sinal = fuso >= 0 ? '+' : '-';
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sinal}${p(Math.trunc(fuso / 60))}:${p(fuso % 60)}`;
}

/** Confere a justificativa (15 a 255 caracteres) quando o evento exige. Devolve o texto limpo. */
function conferirJustificativa(evento, texto) {
	const def = EVENTOS_NFE[evento] || EVENTOS_CTE[evento];
	if (!def || !def.justificativa) return '';
	const t = limparTexto(texto);
	if (t.length < JUSTIFICATIVA.min || t.length > JUSTIFICATIVA.max) {
		throw new ErroEvento(`Informe a justificativa com ${JUSTIFICATIVA.min} a ${JUSTIFICATIVA.max} caracteres (hoje com ${t.length}).`, { campo: 'justificativa' });
	}
	return t;
}

function assinar(xml, { chavePem, certPem }) {
	const sig = new SignedXml({
		privateKey: chavePem, publicCert: certPem, signatureAlgorithm: RSA_SHA1, canonicalizationAlgorithm: C14N,
		getKeyInfoContent: () => `<X509Data><X509Certificate>${certBase64(certPem)}</X509Certificate></X509Data>`,
	});
	sig.addReference({ xpath: "//*[local-name(.)='infEvento']", digestAlgorithm: SHA1, transforms: [ENVELOPED, C14N] });
	sig.computeSignature(xml, { location: { reference: "//*[local-name(.)='infEvento']", action: 'after' } });
	return sig.getSignedXml();
}

/** Evento da NF-e assinado. { evento, chave, cnpj, ambiente, justificativa, sequencia, quando, certificado: { chavePem, certPem } } */
function eventoNFe({ evento, chave, cnpj, ambiente, justificativa = '', sequencia = 1, quando = new Date(), certificado }) {
	const def = EVENTOS_NFE[evento];
	if (!def) throw new ErroEvento(`Evento ${evento} não é de manifestação da NF-e.`);
	const ch = soDigitos(chave);
	if (ch.length !== 44) throw new ErroEvento('Chave de acesso inválida.');
	const just = conferirJustificativa(evento, justificativa);
	const seq = Number(sequencia) || 1;
	const id = `ID${evento}${ch}${String(seq).padStart(2, '0')}`;
	const det = `<detEvento versao="1.00"><descEvento>${def.descricao}</descEvento>${just ? `<xJust>${escapar(just)}</xJust>` : ''}</detEvento>`;
	const xml = `<evento xmlns="${NS.nfe}" versao="1.00"><infEvento Id="${id}"><cOrgao>91</cOrgao><tpAmb>${Number(ambiente)}</tpAmb><CNPJ>${soDigitos(cnpj)}</CNPJ><chNFe>${ch}</chNFe><dhEvento>${dataHoraComFuso(quando)}</dhEvento><tpEvento>${evento}</tpEvento><nSeqEvento>${seq}</nSeqEvento><verEvento>1.00</verEvento>${det}</infEvento></evento>`;
	return { id, xml: assinar(xml, certificado), justificativa: just };
}

/** Evento do tomador do CT-e (610110) assinado. cOrgao = UF da chave (a SEFAZ autorizadora). */
function eventoCTe({ evento = 610110, chave, cnpj, ambiente, justificativa = '', sequencia = 1, quando = new Date(), certificado }) {
	const def = EVENTOS_CTE[evento];
	if (!def) throw new ErroEvento(`Evento ${evento} não é do tomador do CT-e.`);
	const ch = soDigitos(chave);
	if (ch.length !== 44) throw new ErroEvento('Chave de acesso inválida.');
	const just = conferirJustificativa(evento, justificativa);
	const seq = Number(sequencia) || 1;
	const id = `ID${evento}${ch}${String(seq).padStart(3, '0')}`;
	const uf = Number(ch.slice(0, 2));
	if (!Object.values(UFS).includes(uf)) throw new ErroEvento('A chave de acesso não tem uma UF válida.');
	const det = `<detEvento versaoEvento="4.00"><evPrestDesacordo><descEvento>${def.descricao}</descEvento><indDesacordoOper>1</indDesacordoOper><xObs>${escapar(just)}</xObs></evPrestDesacordo></detEvento>`;
	const xml = `<eventoCTe xmlns="${NS.cte}" versao="4.00"><infEvento Id="${id}"><cOrgao>${uf}</cOrgao><tpAmb>${Number(ambiente)}</tpAmb><CNPJ>${soDigitos(cnpj)}</CNPJ><chCTe>${ch}</chCTe><dhEvento>${dataHoraComFuso(quando)}</dhEvento><tpEvento>${evento}</tpEvento><nSeqEvento>${seq}</nSeqEvento>${det}</infEvento></eventoCTe>`;
	return { id, xml: assinar(xml, certificado), justificativa: just };
}

/** Confere a assinatura de um evento (testes e simulador). true/false. */
function assinaturaValida(xmlAssinado, certPem) {
	const { DOMParser } = require('@xmldom/xmldom');
	const doc = new DOMParser().parseFromString(xmlAssinado, 'text/xml');
	const no = doc.getElementsByTagNameNS('http://www.w3.org/2000/09/xmldsig#', 'Signature')[0];
	if (!no) return false;
	const sig = new SignedXml({ publicCert: certPem });
	sig.loadSignature(no);
	try { return sig.checkSignature(xmlAssinado); } catch (e) { return false; }
}

module.exports = { eventoNFe, eventoCTe, assinaturaValida, dataHoraComFuso, conferirJustificativa, limparTexto, ErroEvento };
