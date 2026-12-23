/*
 * Texto de coluna BLOB (ex.: HISTORICO dos títulos): o desktop grava em latin1 e parte do SAX Web em UTF-8. Vale o UTF-8
 * quando os bytes são UTF-8 válido; senão, latin1.
 */
function textoBlob(v) {
	if (!Buffer.isBuffer(v)) return String(v ?? '').trim();
	try { return new TextDecoder('utf-8', { fatal: true }).decode(v).trim(); } catch (e) { return v.toString('latin1').trim(); }
}

module.exports = { textoBlob };
