/*
 * Texto de uma coluna binária (blob) gravada pelos dois sistemas: o SAX desktop grava em latin1 e parte das telas do
 * SAX Web em UTF-8 (ex.: HISTORICO de ct_pagar). Um texto latin1 com acento quase nunca é UTF-8 válido: vale o UTF-8
 * quando ele é válido e o latin1 nos outros casos.
 */
const utf8 = new TextDecoder('utf-8', { fatal: true });

function textoBanco(valor) {
	if (valor === null || valor === undefined) return '';
	if (!Buffer.isBuffer(valor)) return String(valor);
	try { return utf8.decode(valor); } catch (_) { return valor.toString('latin1'); }
}

module.exports = { textoBanco };
