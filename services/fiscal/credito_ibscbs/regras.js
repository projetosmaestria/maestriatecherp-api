/*
 * Créditos de CBS/IBS — regras puras. Base legal em docs/fiscal/creditos_cbs_ibs.md (Decreto 12.955/2026, LC 214/2025).
 */

// Operações imunes, isentas, com alíquota zero ou suspensão não dão crédito ao adquirente (art. 50). O diferimento (CST 510
// e 515) não entra aqui: o vIBSUF/vIBSMun/vCBS da NF-e já vem sem a parte diferida (NT 2025.002), e a parte não
// diferida é devida e dá crédito
const CST_SEM_CREDITO = ['400', '410', '550'];
// Nota de débito da própria empresa que tira crédito dela (tpNFDebito, leiaute NF-e 4.00 da reforma): 01 transferência
// para cooperativa, 02 anulação de crédito por saídas imunes ou isentas, 05 transferência na sucessão, 07 perda em estoque
const DEBITO_ESTORNA = ['01', '02', '05', '07'];
// Nota de crédito em que quem ganha o crédito é o próprio emitente (tpNFCredito): 02 crédito presumido do IBS na ZFM,
// 05 transferência de crédito na sucessão. As demais (01 multa e juros, 03 e 06 retorno por recusa, 04 redução de valores)
// reduzem o débito do emitente e, portanto, o crédito de quem comprou
const CREDITO_DO_EMITENTE = ['02', '05'];
// Diferença aceita entre o crédito esperado e o da Receita (arredondamento dos itens)
const TOLERANCIA = 0.05;
// A API da Receita devolve só o que mudou desde a última busca concluída, no máximo os últimos 8 dias
const DIAS_JANELA_RECEITA = 8;
const BUSCAS_POR_DIA = 4;

const SITUACOES = {
	CONFERE: 'Confere',
	AGUARDANDO_FORNECEDOR: 'Aguardando o fornecedor',
	A_APROPRIAR: 'A apropriar',
	VALOR_DIFERENTE: 'Valor diferente',
	FALTA_NA_RECEITA: 'Falta na Receita',
	FALTA_NO_SAX: 'Nota não lançada no MaestriaTech',
	NAO_CONSULTADO: 'Ainda não consultado',
	SEM_XML: 'Sem XML',
	SEM_CREDITO: 'Sem crédito',
	CANCELADO: 'Nota cancelada',
};
const DIVERGENTES = ['VALOR_DIFERENTE', 'FALTA_NA_RECEITA', 'FALTA_NO_SAX'];

/**
 * O que o documento é para os créditos da empresa (base = raiz do CNPJ; entSai = E ou S no SAX):
 *   AQUISICAO   dá crédito (compra, ou nota de crédito em que a própria empresa ganha o crédito);
 *   ESTORNO     devolução de compra, nota de débito própria que tira crédito ou nota de crédito do fornecedor: abate da
 *               nota citada;
 *   NAO_APLICA  devolução de venda, transferência entre filiais, demais saídas e notas de débito/crédito que mexem no
 *               débito, e não no crédito.
 * propria = a empresa emitiu a nota (só nela o crédito presumido é da empresa).
 */
function classificar(doc, { base, entSai }) {
	const propria = doc.emitenteDoc.slice(0, 8) === base;
	const referencia = doc.referencias.length === 1 ? doc.referencias[0] : null;
	const tipo = (t, ref = null) => ({ tipo: t, referencia: ref, propria });
	const estorno = tipo('ESTORNO', referencia);
	const fora = tipo('NAO_APLICA');
	const dois = (v) => (v ? String(v).padStart(2, '0') : '');
	const debito = doc.finalidade === 6;
	const credito = doc.finalidade === 5;
	if (propria && debito) return DEBITO_ESTORNA.includes(dois(doc.tipoDebito)) ? estorno : fora;
	if (propria && credito) return CREDITO_DO_EMITENTE.includes(dois(doc.tipoCredito)) ? tipo('AQUISICAO') : fora;
	if (entSai === 'S') return propria && doc.finalidade === 4 ? estorno : fora;
	if (propria) return doc.finalidade === 4 || doc.destinatarioDoc.slice(0, 8) === base ? fora : tipo('AQUISICAO');
	if (credito) return CREDITO_DO_EMITENTE.includes(dois(doc.tipoCredito)) ? fora : estorno;
	if (doc.finalidade === 4) return fora;
	return tipo('AQUISICAO');
}

/**
 * Liga os itens do XML aos da nota lançada: pela posição quando a quantidade de itens e todos os valores conferem;
 * senão, só os de valor único nos dois lados. Devolve Map(item do XML → produto); sem certeza, o item fica fora.
 */
function casarItens(itensXml, itensNota) {
	const mapa = new Map();
	const igual = (x, n) => [x.valor, x.valor - x.desconto].some((v) => Math.abs(v - n.total) <= 0.05);
	if (itensXml.length === itensNota.length && itensXml.every((x, i) => igual(x, itensNota[i]))) {
		itensXml.forEach((x, i) => mapa.set(x.item, itensNota[i].produto));
		return mapa;
	}
	for (const x of itensXml) {
		const daNota = itensNota.filter((n) => igual(x, n));
		if (daNota.length === 1 && itensXml.filter((y) => igual(y, daNota[0])).length === 1) mapa.set(x.item, daNota[0].produto);
	}
	return mapa;
}

module.exports = { CST_SEM_CREDITO, DEBITO_ESTORNA, CREDITO_DO_EMITENTE, TOLERANCIA, DIAS_JANELA_RECEITA, BUSCAS_POR_DIA, SITUACOES, DIVERGENTES, classificar, casarItens };
