const { num, arred } = require('../numero');

/*
 * FCP (Fundo de Combate à Pobreza) próprio e FCP-ST do item — como a gravação (UTributos.pas:1428-1467; levantamento
 * 03_tributos_nfe.md, seção 9; tela em 02_produtos_tela.md, seção 5.9). O FCP do destino (operação com DIFAL) é
 * calculado em difal.js sobre a base do DIFAL (decisão 6). Pura.
 *
 * Regra com base "BASE_ICMS": FCP = base do ICMS do item × alíquota.
 * Regra com base "BASE_ICMSST_DIFAL": com ST, FCP-ST = base da ST × alíquota; sem ST e sem DIFAL, FCP sobre a base do
 * ICMS × incidência do DIFAL da regra de ICMS (como o desktop).
 * Item com DIFAL: o FCP vai para o grupo do destino (vFCPUFDest) e não sai como FCP próprio (como o XML).
 *
 * Diferenças do desktop:
 * - A regra de FCP é buscada para todo item e o resultado é sempre do próprio item (D-02, D-18: o desktop herdava a
 *   regra e os valores do item anterior).
 * - Valores em 2 casas (o desktop gravava o FCP com 4); `BASE_FCP` só quando há FCP próprio (defeito 18: com ST a base
 *   ficava preenchida com valor zero e inflava o total).
 * - A base do ICMS usada é a do próprio item (no desktop, `BASE_TEMP` podia ser a base da ST com MVA).
 * - FCP-ST soma no total da nota por item, quando a regra de FCP daquele item manda (D-15; ver totais.js).
 */

/**
 * @param {object} p
 * @param {object} p.regraFcp resultado de regras/fcp.buscar
 * @param {object} p.icms resultado de icms.calcularICMS (base antes do crédito do Simples)
 * @param {object} p.st resultado de st.calcularST
 * @param {boolean} p.temDifal o item tem DIFAL (difal.aplica)
 * @param {number} [p.incidenciaDifal] incidência do DIFAL da regra de ICMS (padrão 100)
 * @returns {{ fcp: { regraId, base, aliquota, valor }, fcpSt: { base, aliquota, valor, somarTotalNota } }}
 */
function calcularFCP({ regraFcp, icms, st, temDifal = false, incidenciaDifal = 100 }) {
	const r = regraFcp || {};
	const aliquota = num(r.aliquota);
	const res = {
		fcp: { regraId: num(r.regraId), base: 0, aliquota: 0, valor: 0 },
		fcpSt: { base: 0, aliquota: 0, valor: 0, somarTotalNota: !!r.somarTotalNota },
	};
	if (!(aliquota > 0)) return res;
	const baseSt = num(st && st.base);
	if (r.baseAliquota === 'BASE_ICMSST_DIFAL' && baseSt > 0 && num(st.valor) > 0) {
		res.fcpSt = { base: arred(baseSt), aliquota, valor: arred((baseSt * aliquota) / 100), somarTotalNota: !!r.somarTotalNota };
		return res;
	}
	if (temDifal) return res; // vai para o FCP do destino (difal.js)
	let base = num(icms && icms.base);
	if (r.baseAliquota === 'BASE_ICMSST_DIFAL') base = (base * num(incidenciaDifal === undefined ? 100 : incidenciaDifal)) / 100;
	if (!(base > 0)) return res;
	res.fcp = { regraId: num(r.regraId), base: arred(base), aliquota, valor: arred((base * aliquota) / 100) };
	return res;
}

module.exports = { calcularFCP };
