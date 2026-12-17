/*
 * Créditos de CBS/IBS — regras puras. Base legal em docs/fiscal/creditos_cbs_ibs.md (Decreto 12.955/2026, LC 214/2025).
 */

// Operações imunes, isentas, com alíquota zero, diferimento ou suspensão não dão crédito ao adquirente (art. 50)
const CST_SEM_CREDITO = ['400', '410', '510', '515', '550'];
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
 *   AQUISICAO   dá crédito;
 *   ESTORNO     devolução de compra, perda em estoque ou nota de crédito do fornecedor: abate da nota citada;
 *   NAO_APLICA  devolução de venda, transferência entre filiais, demais saídas (mexem no débito, não no crédito).
 */
function classificar(doc, { base, entSai }) {
	const propria = doc.emitenteDoc.slice(0, 8) === base;
	const referencia = doc.referencias.length === 1 ? doc.referencias[0] : null;
	const estorno = { tipo: 'ESTORNO', referencia };
	const fora = { tipo: 'NAO_APLICA', referencia: null };
	if (entSai === 'S') {
		const perda = doc.finalidade === 6 && String(doc.tipoDebito).padStart(2, '0') === '07';
		return propria && (doc.finalidade === 4 || perda) ? estorno : fora;
	}
	if (propria) return doc.finalidade === 4 || doc.destinatarioDoc.slice(0, 8) === base ? fora : { tipo: 'AQUISICAO', referencia: null };
	if (doc.finalidade === 5) return estorno;
	if (doc.finalidade === 4) return fora;
	return { tipo: 'AQUISICAO', referencia: null };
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

module.exports = { CST_SEM_CREDITO, TOLERANCIA, DIAS_JANELA_RECEITA, BUSCAS_POR_DIA, SITUACOES, DIVERGENTES, classificar, casarItens };
