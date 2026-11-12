const { num, arred } = require('../numero');
const { valorNaBase } = require('./desconto');

const CST_SEM_BASE = ['04', '05', '06', '07', '08', '09'];

/*
 * PIS e COFINS do item de produto — como a gravação (UTributos.pas:1376-1426; levantamento 03_tributos_nfe.md,
 * seção 8). Decisão 4: a exclusão do ICMS da base é por item. Pura.
 *
 *   base = V − D (+ frete + seguro + outras, com "frete na base") − ICMS-ST da última entrada (com o flag)
 *          − ICMS destacado do item   (índice de incidência 1 da regra)
 *          − II do item               (II não incide, só quando o II está dentro do valor do item)
 *          − outras despesas          (outras não incidem, só quando entraram pela "frete na base")
 *   valor = base × alíquota ÷ 100
 *
 * Decisão de 11/11/2026 (etapa 2, ponto 1): "não incide" tira da base só o que estava nela. O IPI nunca está na base
 * (V − D + despesas), então nunca é tirado; campo de incidência vazio vale "incide" (regras/cofins.js).
 * Diferença do desktop: ele tirava IPI, II e outras sempre que o campo não era 'S', mesmo fora da base.
 *
 * Diferenças do desktop (defeito 17):
 * - O ICMS excluído é o ICMS destacado do item: 0 no Simples com CSOSN 101/201 (o desktop tirava o crédito do Simples).
 * - `max(0, …)` depois de todas as subtrações (no desktop a base podia ficar negativa).
 * Pendente (não há o valor por unidade na regra): PIS/COFINS por quantidade (CST 03), que o desktop também não
 * calcula.
 */

/**
 * @param {object} p
 * @param {number} p.valor vProd; @param {number} p.desconto; @param {number} p.frete; @param {number} p.seguro;
 * @param {number} p.outras despesas rateadas
 * @param {number} p.valorIcms ICMS destacado do item (depois do crédito do Simples)
 * @param {number} p.valorIpi IPI do item (só informativo: não está na base); @param {number} p.valorII II do item
 * @param {boolean} [p.iiNoValor] o II está dentro do valor do item (cálculo "por dentro")
 * @param {number} [p.icmsStUltimaEntrada] ICMS-ST da última entrada do produto × quantidade (SUBTRAIR_ICMSST_BASE_*)
 * @param {object} p.regraCofins resultado de regras/cofins.buscar
 * @returns {{ pis: { cst, base, aliquota, valor, somarTotalNota }, cofins: { ... }, reterValor, regraId }}
 */
function calcularPisCofins({ valor, desconto, frete = 0, seguro = 0, outras = 0, valorIcms = 0, valorIpi = 0, valorII = 0, iiNoValor = false, icmsStUltimaEntrada = 0, regraCofins }) {
	const r = regraCofins || {};
	const despesas = r.freteNaBase ? num(frete) + num(seguro) + num(outras) : 0;
	const inicial = valorNaBase('PIS_COFINS', { valor, desconto }) + despesas;

	const um = (aliquota, indice, _ipiNaBase, iiNaBase, outrasNaBase, subtrairSt, cst, somar) => {
		let base = Math.max(inicial - (subtrairSt ? num(icmsStUltimaEntrada) : 0), 0);
		if (Number(indice) === 1) base -= num(valorIcms);
		if (!iiNaBase && iiNoValor) base -= num(valorII);
		if (!outrasNaBase && r.freteNaBase) base -= num(outras);
		base = arred(base > 0 ? base : 0);
		// Decisão de 11/11/2026 (etapa 4, ponto 11): CST 04 a 09 (monofásico, ST, alíquota zero, isenta, sem
		// incidência, suspensão) não têm base nem valor. Diferença do desktop: ele deixava a base calculada.
		if (CST_SEM_BASE.includes(String(cst).padStart(2, '0'))) base = 0;
		// Ponto 9 do fiscal (aprovado em 11/11/2026): CST 49 (outras operações de saída, ex.: Simples) com alíquota 0 também
		// vai sem base. Diferença do desktop: ele deixava a base calculada com valor 0.
		if (String(cst).padStart(2, '0') === '49' && !(num(aliquota) > 0)) base = 0;
		return { cst, base, aliquota: num(aliquota), valor: arred((base * num(aliquota)) / 100), somarTotalNota: !!somar };
	};

	return {
		regraId: num(r.regraId),
		reterValor: !!r.reterValor,
		pis: um(r.aliquotaPis, r.indiceIncidenciaPis, r.ipiNaBasePis, r.iiNaBasePis, r.outrasDespesasNaBasePis,
			r.subtrairIcmsStBasePis, r.cstPis || '99', r.somarPisTotalNota),
		cofins: um(r.aliquotaCofins, r.indiceIncidenciaCofins, r.ipiNaBaseCofins, r.iiNaBaseCofins, r.outrasDespesasNaBaseCofins,
			r.subtrairIcmsStBaseCofins, r.cstCofins || '99', r.somarCofinsTotalNota),
	};
}

module.exports = { calcularPisCofins };
