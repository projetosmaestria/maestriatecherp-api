/*
 * O que sai para o assistente de IA. Cada ferramenta escolhe os campos (escolher); depois tudo passa por limpar(), a
 * segunda barreira: tira a formatação das telas (<br>, <b>), dados bancários, credenciais e documentos pessoais que venham
 * dentro de um bloco, mascara CPF e corta textos longos.
 */
const TEXTO_MAXIMO = 500;
const PROIBIDOS = /^(banco|agencia|conta|titular|rg|chave_pix|pix|linha_digitavel|boleto_banco|obs_bancaria|obs_pessoal|data_nasc|senha\w*|\w*token\w*|\w*secret\w*|certificado\w*)$/i;
const DOCUMENTOS = /^(cpf|cnpj|doc|documento_pessoa|cliente_documento|fornecedor_documento)$/i;
const CPF_NO_TEXTO = /\b\d{3}\.\d{3}\.(\d{3})-\d{2}\b/g;

/** CPF vira ***.***.789-**; CNPJ (dado de empresa) fica como está. */
function documento(v) {
	const digitos = String(v ?? '').replace(/\D/g, '');
	if (!digitos) return null;
	return digitos.length === 11 ? `***.***.${digitos.slice(6, 9)}-**` : String(v).trim();
}

// Só as marcas de formatação das telas: "de < 5 a > 3" é texto
const MARCAS = /<\/?(?:b|strong|i|em|u|small|p|div|span|font|a|ul|ol|li)(?:\s[^<>]*)?>/gi;
/** Texto das telas sem as marcas de formatação. */
const semMarcas = (t) => t.replace(/<br\s*\/?>/gi, ' ').replace(MARCAS, '')
	.replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
/** O mesmo, em uma linha (mensagens da API). */
const semHtml = (t) => semMarcas(String(t || '')).replace(/\s+/g, ' ').trim();

function texto(v) {
	const t = semMarcas(v).replace(CPF_NO_TEXTO, '***.***.$1-**').trim();
	return t.length > TEXTO_MAXIMO ? `${t.slice(0, TEXTO_MAXIMO)}...` : t;
}

/** Vazios (null, '' e datas zeradas) saem: a resposta fica menor e o assistente não os confunde com dado. */
function limpar(v) {
	if (typeof v === 'string') return texto(v);
	if (Array.isArray(v)) return v.map(limpar);
	if (!v || typeof v !== 'object') return v;
	if (v instanceof Date) return v.toISOString();
	const saida = {};
	for (const [chave, valor] of Object.entries(v)) {
		if (PROIBIDOS.test(chave)) continue;
		const limpo = DOCUMENTOS.test(chave) && typeof valor !== 'object' ? documento(valor) : limpar(valor);
		if (limpo === null || limpo === undefined || limpo === '' || limpo === '0000-00-00') continue;
		saida[chave] = limpo;
	}
	return saida;
}

const escolher = (objeto, campos) => Object.fromEntries(campos.filter((c) => objeto && objeto[c] !== undefined).map((c) => [c, objeto[c]]));

module.exports = { limpar, escolher, documento, semHtml };
