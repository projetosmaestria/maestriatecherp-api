/*
 * Datas da reforma tributária (CBS, IBS) usadas pela emissão. Comunicado conjunto da Receita Federal e do Comitê Gestor do
 * IBS de 23/12/2026: as alíquotas de 2027 valem na nota desde 01/01/2027, mas a cobrança só começa em 01/03/2027.
 * Mudou a data no ato normativo? Muda aqui e no par do desktop (uFuncoesRegrasImpostos.pas) e do SysNF (nfe/ibscbs.py).
 */
const INICIO_ALIQUOTAS_2027 = '2027-01-01';
const INICIO_COBRANCA = '2027-03-01';

const ALIQUOTAS_2026 = Object.freeze({ ibs_estadual: 0.1, ibs_municipal: 0, cbs: 0.9 });
const ALIQUOTAS_2027 = Object.freeze({ ibs_estadual: 0.05, ibs_municipal: 0.05, cbs: 10.4 });

/** Data (Date local ou texto AAAA-MM-DD...) → 'AAAA-MM-DD'. */
function dia(data = new Date()) {
	if (!(data instanceof Date)) return String(data).slice(0, 10);
	return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`;
}

/** O IBS e a CBS já são cobrados na data? (antes disso só são destacados) */
const cobrancaIniciada = (data) => dia(data) >= INICIO_COBRANCA;

/** Alíquotas cheias de IBS e CBS da data, para sugerir na regra nova. */
const aliquotasDaData = (data) => (dia(data) >= INICIO_ALIQUOTAS_2027 ? ALIQUOTAS_2027 : ALIQUOTAS_2026);

module.exports = { INICIO_ALIQUOTAS_2027, INICIO_COBRANCA, ALIQUOTAS_2026, ALIQUOTAS_2027, dia, cobrancaIniciada, aliquotasDaData };
