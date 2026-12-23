const { DOMParser } = require('@xmldom/xmldom');
const { ErroDocumento } = require('./erros');
const { chaveValida } = require('../../vendas/mdfe_cadastro/regras');

/*
 * XML do MDF-e enviado pelo usuário para o "Encerrar por XML" (desktop: Unit de encerramento manual, NFe.ConfirmaMDFeXML).
 * Só entra o mdfeProc autorizado (cStat 100), modelo 58, com o protocolo da mesma chave. Tudo que se usa depois (chave,
 * protocolo, ambiente, cidade) sai daqui, nunca do que a tela mandou. "Recuperar XML" (mdfe_recuperar.js) usa também
 * lerAssinado, que aceita o MDF-e sem o protocolo. Puro: não consulta banco nem rede.
 */
const NS = 'http://www.portalfiscal.inf.br/mdfe';
const NS_ASSINATURA = 'http://www.w3.org/2000/09/xmldsig#';
const LIMITE = 2 * 1024 * 1024;

const recusar = (mensagem) => { throw new ErroDocumento(422, mensagem, { codigo: 'arquivo_invalido' }); };

function abrir(xml) {
	const falhar = (mensagem) => { throw new Error(mensagem); };
	return new DOMParser({ errorHandler: { warning: falhar, error: falhar, fatalError: falhar } }).parseFromString(xml, 'text/xml');
}

/** Filhos diretos `tag` do elemento, no namespace do MDF-e. */
function filhos(no, tag) {
	const lista = [];
	for (let n = no ? no.firstChild : null; n; n = n.nextSibling) if (n.nodeType === 1 && n.localName === tag && n.namespaceURI === NS) lista.push(n);
	return lista;
}
/** O elemento do caminho, ou null; repetido onde o leiaute só aceita um, recusa (não há como saber qual vale). */
function um(no, ...caminho) {
	return caminho.reduce((atual, tag) => {
		const lista = filhos(atual, tag);
		if (lista.length > 1) recusar(`O arquivo tem mais de um ${tag}: não é o XML de um MDF-e autorizado.`);
		return lista[0] || null;
	}, no);
}
const valor = (no, ...caminho) => { const e = um(no, ...caminho); return e ? String(e.textContent || '').trim() : ''; };

/** Abre o arquivo e confere que é um MDF-e com chave válida: { xml, raiz, inf, chave }. */
function identificar(arquivo) {
	const xml = typeof arquivo === 'string' ? arquivo.replace(/^\uFEFF/, '').trim() : '';
	if (!xml) recusar('Envie o arquivo XML do MDF-e autorizado.');
	if (Buffer.byteLength(xml, 'utf8') > LIMITE) recusar('O arquivo passou de 2 MB: não é o XML de um MDF-e.');
	if (/<!\s*(DOCTYPE|ENTITY)/i.test(xml)) recusar('O arquivo tem declarações que o XML de um MDF-e não tem (DOCTYPE ou ENTITY).');
	let raiz = null;
	try { raiz = abrir(xml).documentElement; } catch (e) { recusar('O arquivo não é um XML válido.'); }
	if (!raiz || raiz.namespaceURI !== NS || !['mdfeProc', 'MDFe'].includes(raiz.localName)) recusar('O arquivo não é o XML de um MDF-e.');
	const inf = raiz.localName === 'MDFe' ? um(raiz, 'infMDFe') : um(raiz, 'MDFe', 'infMDFe');
	if (!inf) recusar('O arquivo não é o XML de um MDF-e.');
	const chave = String(inf.getAttribute('Id') || '').replace(/^MDFe/, '');
	if (!chaveValida(chave)) recusar('A chave de acesso do arquivo é inválida.');
	if (chave.slice(20, 22) !== '58' || valor(inf, 'ide', 'mod') !== '58') recusar('O arquivo não é de um MDF-e (modelo 58).');
	return { xml, raiz, inf, chave };
}

/** MDF-e assinado, com ou sem o protocolo: { xml, chave, digest }. 422 (codigo arquivo_invalido) com o motivo. */
function lerAssinado(arquivo) {
	const { xml, inf, chave } = identificar(arquivo);
	const digests = inf.parentNode.getElementsByTagNameNS(NS_ASSINATURA, 'DigestValue');
	if (digests.length !== 1) recusar('O arquivo não tem a assinatura do MDF-e.');
	return { xml, chave, digest: String(digests[0].textContent || '').trim() };
}

/**
 * Lê e confere o arquivo: { xml, chave, cnpj, serie, numero, ambiente, protocolo, emitido_em, uf_fim, municipio, municipio_nome, digestProtocolo }.
 * `municipio` é o primeiro de descarregamento, como no desktop. 422 (codigo arquivo_invalido) com o motivo.
 */
function lerAutorizado(arquivo) {
	const { xml, raiz, inf, chave } = identificar(arquivo);
	const prot = raiz.localName === 'mdfeProc' ? um(raiz, 'protMDFe', 'infProt') : null;
	const protocolo = valor(prot, 'nProt');
	if (!prot || !/^\d{15}$/.test(protocolo)) recusar('O arquivo não tem o protocolo de autorização. Envie o XML autorizado (mdfeProc).');
	if (valor(prot, 'chMDFe') !== chave) recusar('O protocolo do arquivo é de outro MDF-e.');
	const cstat = valor(prot, 'cStat');
	if (cstat !== '100') recusar(`O MDF-e do arquivo não está autorizado (retorno ${/^\d{3,4}$/.test(cstat) ? cstat : 'desconhecido'} da SEFAZ).`);
	const ambiente = { 1: 'producao', 2: 'homologacao' }[valor(inf, 'ide', 'tpAmb')];
	if (!ambiente) recusar('O arquivo não informa o ambiente do MDF-e.');
	if (valor(prot, 'tpAmb') && valor(prot, 'tpAmb') !== valor(inf, 'ide', 'tpAmb')) recusar('O protocolo do arquivo é de outro ambiente.');
	const [descarga] = filhos(um(inf, 'infDoc'), 'infMunDescarga');
	return {
		xml, chave, cnpj: chave.slice(6, 20), serie: String(Number(chave.slice(22, 25))), numero: Number(chave.slice(25, 34)), ambiente, protocolo,
		emitido_em: valor(inf, 'ide', 'dhEmi'), uf_fim: valor(inf, 'ide', 'UFFim'),
		municipio: valor(descarga, 'cMunDescarga'), municipio_nome: valor(descarga, 'xMunDescarga'), digestProtocolo: valor(prot, 'digVal'),
	};
}

module.exports = { lerAutorizado, lerAssinado, LIMITE };
