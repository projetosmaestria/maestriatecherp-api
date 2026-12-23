const consulta = require('../../fiscal/dfe/consulta');
const { xmlDoDocumento, SEM_XML } = require('./xml');
const { ErroLancamento, motivoParaNaoLancar } = require('./regras');

/*
 * Lançar a entrada a partir de Vendas > Documentos fiscais recebidos (docs/nota_entrada/04_documentos_recebidos.md):
 *   entradaDaNfe: entrega o XML gravado para a tela da nota de entrada, que segue a conferência de sempre (../xml_nota);
 *   cte.js: confere e grava o conhecimento de transporte como nota de frete, um ou vários de uma vez.
 */

/** NF-e pronta para a tela da nota de entrada: { id, empresa, numero, emitente, valor, xml }. */
async function entradaDaNfe(req, id) {
	const d = await consulta.lerDocumento(req, id);
	if (d.tipo !== 'NFE') throw new ErroLancamento(422, 'Este documento é um CT-e: lance o frete em Documentos recebidos.');
	if (d.nota_lancada) throw new ErroLancamento(409, `A NF-e já foi lançada (nota de código ${d.nota_lancada}).`, { nota: d.nota_lancada });
	const motivo = motivoParaNaoLancar(d);
	if (motivo) throw new ErroLancamento(422, motivo);
	const xml = await xmlDoDocumento(d);
	if (!xml) throw new ErroLancamento(409, SEM_XML.NFE);
	return { id: d.id, empresa: d.empresa, empresa_nome: d.empresa_nome, numero: d.numero, emitente: d.emitente, valor: d.valor, xml };
}

module.exports = { entradaDaNfe, ErroLancamento, cte: require('./cte') };
