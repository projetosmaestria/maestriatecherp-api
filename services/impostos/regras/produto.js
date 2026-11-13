/*
 * Atributos do produto usados pelas regras fiscais (cad_prod, banco publico). Fonte: as consultas iniciais de RegraICMS_New,
 * RegraIPIeII_New, RegraCofins, RegraFCP, RegraCFOP (sax/_Shared/uFuncoesRegrasImpostos.pas).
 */

const int = (v) => (v === null || v === undefined || v === '' ? 0 : parseInt(v, 10) || 0);

/** @returns {Promise<{grupo,subgrupo,marca,classFiscal,tipo,origem,origemTexto,cest,ppb}>} zeros/vazio se o produto não existir */
async function carregarProduto(db, produtoId) {
	const [p] = await db.consultar(
		`SELECT GRUPO, SUBGRUPO, MARCA, CLASS_FISCAL, CEST, TIPO, ORIGEM, PPB FROM ${db.publico}.cad_prod WHERE CODIGO = :produto`,
		{ produto: int(produtoId) });
	if (!p) return { grupo: 0, subgrupo: 0, marca: 0, classFiscal: 0, tipo: 0, origem: 0, origemTexto: '', cest: '', ppb: '' };
	return {
		grupo: int(p.GRUPO), subgrupo: int(p.SUBGRUPO), marca: int(p.MARCA), classFiscal: int(p.CLASS_FISCAL), tipo: int(p.TIPO),
		origem: int(p.ORIGEM), origemTexto: p.ORIGEM === null || p.ORIGEM === undefined ? '' : String(p.ORIGEM),
		cest: p.CEST === null || p.CEST === undefined ? '' : String(p.CEST), ppb: p.PPB === null || p.PPB === undefined ? '' : String(p.PPB),
	};
}

module.exports = { carregarProduto, int };
