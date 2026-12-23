const distribuicao = require('../../fiscal/dfe/distribuicao');
const { PRI, consultar } = require('../xml_nota/banco');
const { SEM_XML } = require('./regras');

const RAIZ = { NFE: /<(\w+:)?infNFe[\s>]/, CTE: /<(\w+:)?infCte[\s>]/ };

/** XML completo do documento: o baixado pelo SAX Web ou o que o desktop guardou na linha. null = só o resumo. */
async function xmlDoDocumento(d) {
	const xml = await distribuicao.xmlGravado(d.id, 'COMPLETO');
	if (xml) return xml;
	const [l] = await consultar(`SELECT XML FROM ${PRI()}.nfe_destinadas WHERE ID = :id`, { id: d.id });
	const doDesktop = l && l.XML ? String(l.XML) : '';
	return RAIZ[d.tipo].test(doDesktop) ? doDesktop : null;
}

module.exports = { xmlDoDocumento, SEM_XML };
