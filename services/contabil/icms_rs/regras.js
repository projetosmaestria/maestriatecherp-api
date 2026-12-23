const { arredondar } = require('../../sped_fiscal/formatar');

/*
 * Importação e antecipação do ICMS no RS: contas e datas, sem banco (docs/sped_fiscal/regras_uf.md).
 *   ANTECIPACAO  mercadoria de outro estado (RICMS/RS, Livro I, art. 46, § 4º): débito no mês da entrada pela diferença entre
 *                a alíquota interna e o ICMS da nota; crédito no mês seguinte. Dispensada com diferença de até 6 pontos.
 *   IMPORTACAO   débito no mês do desembaraço; crédito no mês da entrada ou, no sistema especial, no mês seguinte ao débito
 *                (ou no da entrada, se for depois). IN DRP 45/98, Título I, Capítulo XXXVIII.
 * As competências são 'AAAA-MM-01'.
 */

const TIPOS = { ANTECIPACAO: 'Antecipação', IMPORTACAO: 'Importação' };
const FORMAS = { PAGAMENTO_FATO_GERADOR: 'Pago no desembaraço', SISTEMA_ESPECIAL: 'Sistema especial de pagamento', COMPENSACAO_SALDO: 'Compensado com saldo credor' };
const GUIAS = { DOCUMENTO_ESTADUAL: 'Guia do estado (GA)', GNRE: 'GNRE' };
const ALIQUOTA_INTERNA = 17;
const DIFERENCA_DISPENSADA = 6;
// Compra para revenda ou industrialização, sem substituição tributária
const CFOP_ANTECIPACAO = new Set(['2101', '2102', '2111', '2113', '2116', '2117', '2118', '2120', '2121', '2122', '2126']);
const CST_COM_ST = new Set(['10', '30', '60', '70']);

const n = (v) => Number(v) || 0;
const r2 = (v) => arredondar(n(v), 2);
const texto = (v) => String(v ?? '').trim();
const algarismos = (v) => texto(v).replace(/\D/g, '');
const isoData = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : texto(v).slice(0, 10));
const dataValida = (v) => { const t = texto(v); const d = new Date(`${t}T00:00:00Z`); return /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === t; };

const competencia = (data) => `${isoData(data).slice(0, 7)}-01`;
/** 'AAAA-MM' ou 'AAAA-MM-DD' → 'AAAA-MM-01'; null se inválida. */
const lerCompetencia = (v) => (/^\d{4}-(0[1-9]|1[0-2])(-\d{2})?$/.test(texto(v)) ? competencia(`${texto(v).slice(0, 7)}-01`) : null);
function mesSeguinte(comp) {
	const [a, m] = comp.split('-').map(Number);
	return m === 12 ? `${a + 1}-01-01` : `${a}-${String(m + 1).padStart(2, '0')}-01`;
}
const maior = (a, b) => (a > b ? a : b);

/** Mês do débito e mês sugerido do crédito. */
function competencias({ tipo, entrada, desembaraco, forma }) {
	if (tipo === 'ANTECIPACAO') return { debito: competencia(entrada), credito: mesSeguinte(competencia(entrada)) };
	const debito = competencia(desembaraco);
	return { debito, credito: forma === 'SISTEMA_ESPECIAL' ? maior(mesSeguinte(debito), competencia(entrada)) : competencia(entrada) };
}

/** Antecipação do item: base da nota pela alíquota interna, menos o ICMS da nota. */
const antecipacao = ({ base, icms, interna }) => Math.max(0, r2(r2((n(base) * n(interna)) / 100) - n(icms)));

/** O item da nota entra na antecipação? */
function itemAntecipavel(it, interna = ALIQUOTA_INTERNA) {
	return CFOP_ANTECIPACAO.has(algarismos(it.CFOP)) && n(it.BASE_ICMS) > 0 && !(n(it.VALOR_SUBST) > 0) && !CST_COM_ST.has(algarismos(it.CST).slice(-2))
		&& r2(interna - n(it.ALIQ_ICMS)) > DIFERENCA_DISPENSADA;
}
const itemImportado = (it) => algarismos(it.CFOP).startsWith('3') && n(it.VALOR_ICMS) > 0;

/** Itens do lançamento com os valores sugeridos, a partir dos itens do espelho da nota. */
function sugerirItens(tipo, itens) {
	const importacao = tipo === 'IMPORTACAO';
	return (itens || []).filter((it) => n(it.PRODUTO) > 0 && (importacao ? itemImportado(it) : itemAntecipavel(it))).map((it) => {
		const interna = importacao ? null : ALIQUOTA_INTERNA;
		const valor = importacao ? r2(it.VALOR_ICMS) : antecipacao({ base: it.BASE_ICMS, icms: it.VALOR_ICMS, interna });
		return { ITEM: n(it.ITEM), PRODUTO: n(it.PRODUTO), BASE: r2(it.BASE_ICMS), ALIQUOTA: r2(it.ALIQ_ICMS), ICMS: r2(it.VALOR_ICMS), ALIQUOTA_INTERNA: interna, VALOR_DEBITO: valor, VALOR_CREDITO: valor };
	}).filter((x) => x.VALOR_DEBITO > 0);
}

module.exports = { TIPOS, FORMAS, GUIAS, ALIQUOTA_INTERNA, DIFERENCA_DISPENSADA, CFOP_ANTECIPACAO, n, r2, texto, algarismos, isoData, dataValida, competencia, lerCompetencia, mesSeguinte, competencias, antecipacao, itemAntecipavel, itemImportado, sugerirItens };
