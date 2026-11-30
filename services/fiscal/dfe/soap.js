const zlib = require('zlib');
const { ler, primeiro, todos, valor, filho } = require('../../vendas/impressao_faturamento/danfe/xml');

/*
 * Mensagens SOAP 1.2 dos serviços da SEFAZ (Distribuição DF-e da NF-e e do CT-e e recepção de eventos) e a leitura
 * das respostas. Funções puras: sem rede e sem banco.
 *
 *   NF-e: NT 2014.002 (distDFeInt versão 1.01: distNSU/ultNSU, consNSU/NSU, consChNFe/chNFe)
 *   CT-e: NT 2015.002 (distDFeInt versão 1.00: distNSU/ultNSU, consNSU/NSU)
 */

const NS = {
	soap: 'http://www.w3.org/2003/05/soap-envelope',
	nfe: 'http://www.portalfiscal.inf.br/nfe',
	cte: 'http://www.portalfiscal.inf.br/cte',
	nfeDist: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe',
	cteDist: 'http://www.portalfiscal.inf.br/cte/wsdl/CTeDistribuicaoDFe',
	nfeEvento: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4',
	cteEvento: 'http://www.portalfiscal.inf.br/cte/wsdl/CTeRecepcaoEventoV4',
};

const ACOES = {
	NFE_DIST: `${NS.nfeDist}/nfeDistDFeInteresse`,
	CTE_DIST: `${NS.cteDist}/cteDistDFeInteresse`,
	NFE_EVENTO: `${NS.nfeEvento}/nfeRecepcaoEvento`,
	CTE_EVENTO: `${NS.cteEvento}/cteRecepcaoEvento`,
};

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const nsu15 = (n) => String(BigInt(soDigitos(n) || '0')).padStart(15, '0');

function envelope(corpo) {
	return `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap12="${NS.soap}"><soap12:Body>${corpo}</soap12:Body></soap12:Envelope>`;
}

/** distDFeInt da NF-e: { ambiente, uf (código IBGE), cnpj, ultNsu | nsu | chave } */
function distNFe({ ambiente, uf, cnpj, ultNsu = null, nsu = null, chave = null }) {
	let pedido;
	if (chave) pedido = `<consChNFe><chNFe>${soDigitos(chave)}</chNFe></consChNFe>`;
	else if (nsu !== null) pedido = `<consNSU><NSU>${nsu15(nsu)}</NSU></consNSU>`;
	else pedido = `<distNSU><ultNSU>${nsu15(ultNsu || 0)}</ultNSU></distNSU>`;
	const dist = `<distDFeInt xmlns="${NS.nfe}" versao="1.01"><tpAmb>${Number(ambiente)}</tpAmb><cUFAutor>${Number(uf)}</cUFAutor><CNPJ>${soDigitos(cnpj)}</CNPJ>${pedido}</distDFeInt>`;
	return envelope(`<nfeDistDFeInteresse xmlns="${NS.nfeDist}"><nfeDadosMsg>${dist}</nfeDadosMsg></nfeDistDFeInteresse>`);
}

/** distDFeInt do CT-e: { ambiente, uf, cnpj, ultNsu | nsu } */
function distCTe({ ambiente, uf, cnpj, ultNsu = null, nsu = null }) {
	const pedido = nsu !== null ? `<consNSU><NSU>${nsu15(nsu)}</NSU></consNSU>` : `<distNSU><ultNSU>${nsu15(ultNsu || 0)}</ultNSU></distNSU>`;
	const dist = `<distDFeInt xmlns="${NS.cte}" versao="1.00"><tpAmb>${Number(ambiente)}</tpAmb><cUFAutor>${Number(uf)}</cUFAutor><CNPJ>${soDigitos(cnpj)}</CNPJ>${pedido}</distDFeInt>`;
	return envelope(`<cteDistDFeInteresse xmlns="${NS.cteDist}"><cteDadosMsg>${dist}</cteDadosMsg></cteDistDFeInteresse>`);
}

/** Lote de eventos da NF-e (envEvento com 1 a 20 eventos já assinados). */
function envelopeEventoNFe(eventosAssinados, idLote) {
	const lote = `<envEvento xmlns="${NS.nfe}" versao="1.00"><idLote>${soDigitos(idLote).slice(0, 15) || '1'}</idLote>${eventosAssinados.join('')}</envEvento>`;
	return envelope(`<nfeDadosMsg xmlns="${NS.nfeEvento}">${lote}</nfeDadosMsg>`);
}

/** Evento do CT-e (eventoCTe assinado; o CT-e não usa lote). */
function envelopeEventoCTe(eventoAssinado) {
	return envelope(`<cteDadosMsg xmlns="${NS.cteEvento}">${eventoAssinado}</cteDadosMsg>`);
}

/** Corpo da resposta sem o envelope; lança Error com o Fault quando houver. */
function corpoDaResposta(xml) {
	const raiz = ler(xml);
	const fault = primeiro(raiz, 'Fault');
	if (fault) {
		const motivo = valor(primeiro(fault, 'Reason') || fault, 'Text') || valor(fault, 'faultstring') || 'falha SOAP';
		const e = new Error(`a SEFAZ devolveu uma falha SOAP: ${motivo}`);
		e.soapFault = true;
		throw e;
	}
	return raiz;
}

/** docZip (base64 de gzip) → XML. */
function abrirDocZip(base64) {
	return zlib.gunzipSync(Buffer.from(String(base64).replace(/\s+/g, ''), 'base64')).toString('utf8');
}

/** Retorno da distribuição: { tpAmb, cStat, xMotivo, dhResp, ultNSU, maxNSU, documentos: [{ nsu, schema, xml }] } */
function lerRetornoDist(xml) {
	const raiz = corpoDaResposta(xml);
	const ret = primeiro(raiz, 'retDistDFeInt');
	if (!ret) throw new Error('A resposta da SEFAZ não tem o retorno da distribuição (retDistDFeInt).');
	const lote = filho(ret, 'loteDistDFeInt');
	const documentos = todos(lote, 'docZip').map((d) => {
		let conteudo = '';
		let erro = null;
		try { conteudo = abrirDocZip(d.texto); } catch (e) { erro = `docZip ilegível (${e.message})`; }
		return { nsu: soDigitos(d.atributos.NSU), schema: String(d.atributos.schema || ''), xml: conteudo, erro };
	});
	return {
		tpAmb: Number(valor(ret, 'tpAmb')) || 0, cStat: Number(valor(ret, 'cStat')) || 0, xMotivo: valor(ret, 'xMotivo'),
		dhResp: valor(ret, 'dhResp'), ultNSU: soDigitos(valor(ret, 'ultNSU')) || '0', maxNSU: soDigitos(valor(ret, 'maxNSU')) || '0', documentos,
	};
}

/** Retorno do lote de eventos da NF-e: { cStat, xMotivo, eventos: [{ chave, tpEvento, cStat, xMotivo, nProt, dhRegEvento, xml }] } */
function lerRetornoEventoNFe(xml) {
	const raiz = corpoDaResposta(xml);
	const ret = primeiro(raiz, 'retEnvEvento');
	if (!ret) throw new Error('A resposta da SEFAZ não tem o retorno do lote de eventos (retEnvEvento).');
	const eventos = todos(ret, 'retEvento').map((r) => {
		const inf = filho(r, 'infEvento');
		return {
			chave: valor(inf, 'chNFe'), tpEvento: Number(valor(inf, 'tpEvento')) || 0, cStat: Number(valor(inf, 'cStat')) || 0,
			xMotivo: valor(inf, 'xMotivo'), nProt: soDigitos(valor(inf, 'nProt')), dhRegEvento: valor(inf, 'dhRegEvento'),
		};
	});
	return { cStat: Number(valor(ret, 'cStat')) || 0, xMotivo: valor(ret, 'xMotivo'), eventos };
}

/** Retorno do evento do CT-e: { cStat, xMotivo, nProt, dhRegEvento, chave, tpEvento } */
function lerRetornoEventoCTe(xml) {
	const raiz = corpoDaResposta(xml);
	const ret = primeiro(raiz, 'retEventoCTe');
	if (!ret) throw new Error('A resposta da SEFAZ não tem o retorno do evento (retEventoCTe).');
	const inf = filho(ret, 'infEvento');
	return {
		cStat: Number(valor(inf, 'cStat')) || 0, xMotivo: valor(inf, 'xMotivo'), nProt: soDigitos(valor(inf, 'nProt')),
		dhRegEvento: valor(inf, 'dhRegEvento'), chave: valor(inf, 'chCTe'), tpEvento: Number(valor(inf, 'tpEvento')) || 0,
	};
}

module.exports = {
	NS, ACOES, distNFe, distCTe, envelopeEventoNFe, envelopeEventoCTe, lerRetornoDist, lerRetornoEventoNFe, lerRetornoEventoCTe,
	abrirDocZip, corpoDaResposta, nsu15,
};
