/*
 * Conversões comuns das telas (puras): texto, inteiro positivo, data ISO (AAAA-MM-DD válida), valor em reais
 * ("1.234,56", "1234.56" ou número) e arredondamento em centavos.
 */

const texto = (v) => String(v ?? '').trim();

/** Inteiro maior que zero, ou 0. */
const inteiro = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : 0; };

/** Data AAAA-MM-DD existente (os 10 primeiros caracteres), ou ''. */
function dataIso(v) {
	const s = texto(v).slice(0, 10);
	if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '';
	const d = new Date(`${s}T00:00:00Z`);
	return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s) ? s : '';
}

/** Data local em AAAA-MM-DD. */
const p2 = (n) => String(n).padStart(2, '0');
const isoLocal = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;

/** Valor em reais: aceita "1.234,56", "1234.56" ou número. NaN quando não é número. */
function valorReais(v) {
	if (typeof v === 'number') return v;
	const s = texto(v);
	if (!s) return NaN;
	const normal = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
	return /^-?\d+(\.\d+)?$/.test(normal) ? Number(normal) : NaN;
}

/** Arredonda em centavos. */
const r2 = (v) => Math.round((Number(v) || 0) * 100) / 100;

module.exports = { texto, inteiro, dataIso, isoLocal, valorReais, r2 };
